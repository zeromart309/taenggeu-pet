"""Only on a disposable GitHub-hosted Mac, after encrypted artifact upload."""
import os, subprocess as sp, pathlib, time, hashlib, json, shutil
from pathlib import Path
assert os.environ['RUNNER_ENVIRONMENT']=='github-hosted' and os.environ['RUNNER_OS']=='macOS'
root=Path(os.environ['RUNNER_TEMP'])/'upgrade'
root.mkdir()
base=Path.home()/'Library/Application Support/com.taenggeu.pet'
assert not base.exists()
def run(*a): sp.run(a,check=True,timeout=90,stdout=sp.DEVNULL)
old=root/'old.dmg'
run('curl','-fsSL','--retry','2','https://github.com/zeromart309/taenggeu-pet-releases/releases/download/v0.8.0/TaenggeuPet-0.8.0-macos-universal.dmg','-o',old)
assert hashlib.sha256(old.read_bytes()).hexdigest()=='f631207ff1d3db4c2afc74168f815c1178cdeab89b7e84279a192cad1429a286'
app=root/'TaenggeuPet.app'
mount=root/'mounted'
mount.mkdir()
def install(dmg):
    run('hdiutil','attach','-readonly','-noautoopen','-nobrowse','-mountpoint',mount,dmg)
    try:run('ditto',mount/app.name,app)
    finally:run('hdiutil','detach',mount)
    run('codesign','--verify','--deep','--strict',app)
def launch():
    sp.run(['python3','scripts/rc-verify-universal.py',app/'Contents/MacOS/TaenggeuPet'],check=True)
    print('Launching Universal app on', os.uname().machine, flush=True)
    p=sp.Popen([app/'Contents/MacOS/TaenggeuPet'],stdout=sp.DEVNULL,stderr=sp.DEVNULL)
    for _ in range(60):
        assert p.poll() is None
        time.sleep(1)
        if (base/'sync.json').is_file() and not json.loads((base/'sync.json').read_text()).get('fixturePending'):
            time.sleep(4)
            assert p.poll() is None
            break
    else:
        p.kill()
        raise RuntimeError('Sync store did not initialize')
    p.terminate()
    try:p.wait(8)
    except sp.TimeoutExpired:p.kill();p.wait()
install(old)
launch()
print('Old official DMG launched',flush=True)
sync=base/'sync.json'
s=json.loads(sync.read_text())
s.update(fixturePending=True,automatic=False,choices={'fixture':'later'},pins=['first-day'])
sync.write_text(json.dumps(s))
settings=base/'settings.json'
v=json.loads(settings.read_text()) if settings.exists() else {}
v.update(theme='dark',albumMotion=True,cursorKeepTextBeam=True)
settings.write_text(json.dumps(v))
marker=base/'retention.txt'
marker.write_text('preserve')
backup=root/'rollback.app'
app.rename(backup)
install(next(Path('release-assets').glob('*.dmg')))
req=sp.check_output(['scripts/macos-codesign.sh','requirement',backup],text=True).strip()
run('codesign','--verify','--strict','--all-architectures','-R','='+req,app)
launch()
a=json.loads(sync.read_text())
v=json.loads(settings.read_text())
assert all(a[k]==s[k] for k in ['deviceId','apiBase','automatic','choices','pins'])
assert v['theme']=='dark' and 'albumMotion' not in v and 'cursorKeepTextBeam' not in v
assert marker.read_text()=='preserve'
print('Candidate launch, requirement, settings cleanup and state retention passed',flush=True)
app.rename(root/'candidate.app')
backup.rename(app)
launch()
assert marker.read_text()=='preserve'
print('Original app restored and relaunched')
