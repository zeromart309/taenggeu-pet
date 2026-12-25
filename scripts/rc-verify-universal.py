"""Check both Mach-O slices using the selected Xcode tools."""
from pathlib import Path
import subprocess
import sys
import tempfile


def architectures(binary):
    return subprocess.check_output(['lipo', '-archs', binary], text=True).split()


binary = Path(sys.argv[1])
expected = ['arm64', 'x86_64']
actual = sorted(architectures(binary))
if actual != expected:
    raise SystemExit(f'{binary.name}: expected {expected}, found {actual}')
with tempfile.TemporaryDirectory() as folder:
    for arch in expected:
        thin = Path(folder) / arch
        subprocess.run(['lipo', binary, '-thin', arch, '-output', thin], check=True)
        if architectures(thin) != [arch]:
            raise SystemExit(f'Failed to verify {arch} slice')
print(f'{binary.name}: extracted and verified arm64 and x86_64', flush=True)
