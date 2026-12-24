// Inject only in the dedicated server. Fail on integration drift rather than silently losing a gate.
export function integrate(source, id) {
  const file = id.split('/').pop();
  const edit = (a, b) => {
    if (!source.includes(a)) throw Error(file + ' changed: missing ' + a);
    source = source.replace(a, b);
  };
  const client = "import {member,owner,requirePass} from '/scripts/passport/client.js';\n";
  switch (file) {
    case 'achievementFx.ts':
      edit(
        '  function defer() {',
        "  window.addEventListener('taenggeu:account-change',()=>{queue.clear();clearTimeout(retry);dismiss()}); function defer() {",
      );
      edit(
        '    if (blocked || quiet()) {',
        '    if(!member()||!queue.size)return; if (blocked || quiet()) {',
      );
      return client + source;
    case 'badges.ts':
      edit("localStorage.getItem('taenggeu.' + key)", "localStorage.getItem('lab.'+owner()+'.' + key)");
      return client + source;
    case 'settingsMain.ts':
      edit(
        "localStorage.setItem('taenggeu.albumNotice'",
        "localStorage.setItem('lab.'+owner()+'.albumNotice'",
      );

      edit("'./passportSettings'", "'/scripts/passport/settings.js'");
      edit('bindPortablePreferences(key=>translate(key));', '');
      edit('void appVersion.then((ver) => sendDailyTelemetryIfEnabled(saved, ver));', '');
      edit(
        '    const revision = settingsRevision;\n    try {\n      const next = await applyBuiltinPreset(preset);',
        `    if (!member()) { skin.disabled=false; skinPreview.setBusy(false); return; }
    const revision = settingsRevision;
    try {
      const next = await applyBuiltinPreset(preset);`,
      );
      edit(
        "onChangePosture: (posture) => change('posture', posture)",
        "onChangePosture: (posture) => member()?change('posture', posture):skinPreview.update({...saved,posture})",
      );
      edit('if (!isTauriRuntime || import.meta.env.DEV) return;', 'if (!isTauriRuntime) return;');
      edit(
        'if (isTauriRuntime && !import.meta.env.DEV) {',
        "if (isTauriRuntime) { window.addEventListener('taenggeu:account-change',()=>void syncCollection());",
      );

      return client + source;
    case 'rewardTickets.ts':
      edit(
        "import {getSyncState,setSyncPreferences} from '../sync/client';",
        `import {member,option,opt,owner as identity} from '/scripts/passport/client.js';
 import {t as label} from '/scripts/passport/copy.js';
 const getSyncState=async()=>({owner:identity(),passport:member(),pins:option('pins')||[]});
 const setSyncPreferences=async({owner,pins})=>{if(owner===identity())opt('pins',pins)};`,
      );
      edit(
        '    list.replaceChildren();',
        `    list.replaceChildren();
    if(expanded && member() && ['ticketAll','ticketEarned'].includes(filter)){
      const row=el('li')
      const card=button('',()=>document.querySelector('[data-act=pin]')?.scrollIntoView({block:'center'}))
      card.className='album-card foil'
      card.style.setProperty('--h','36')
      card.append(el('small','№ 00','album-id'),el('span','✦','award'),el('strong','✓ '+label('first'),'album-name'),el('span',label('pin'),'album-reward'))
      row.append(card);list.append(row)
    }`,
      );
      edit('if (!items.length) list.append', 'if (!list.children.length && !items.length) list.append');
      edit(
        '    const state=await getSyncState();',
        '    if(dialog.open)dialog.close();const state=await getSyncState();',
      );
      return source;
    case 'usageSettings.ts':
      edit('  function openWall() {', '  function openWall() {if(!member())return;');
      edit('if (destination !== undefined) {', 'if (member() && destination !== undefined) {');
      edit("if (event.key !== 'taenggeu.albumFlash'", "if (!member() || event.key !== 'taenggeu.albumFlash'");
      edit(
        'if (busy || tickets.dialog.open) return;',
        'if (busy || tickets.dialog.open) return;const who=owner();',
      );
      edit(
        '      if (previous && JSON.stringify',
        "      if(who!==owner()){summary=undefined;queueMicrotask(()=>refresh('get_usage'));return} if (previous && JSON.stringify",
      );
      return client + source;
    case 'catalog.ts':
      if (!id.endsWith('/workshop/catalog.ts')) return;
      edit('!import.meta.env.DEV && isTauri && REWARD_GOALS', 'isTauri && REWARD_GOALS');
      return source;
    case 'welcome.ts':
      edit(
        "skins.textContent = t('appearance') + ' › ' + t('skin');",
        "skins.textContent = member()?t('appearance') + ' › ' + t('skin'):labText('join');",
      );
      edit("visitSettings('appearance'", "visitSettings(member()?'appearance':'lab-join'");
      return client + "import {t as labText} from '/scripts/passport/copy.js';\n" + source;
    case 'petMain.ts':
      edit('const togglePosture =', 'mountPet(scene, refreshMusic); const togglePosture =');
      edit('const allowed = (headphones', 'const allowed = !!member() && (headphones');
      edit(
        'const applyPresetById = async (presetId: string) => {',
        "const applyPresetById = async (presetId: string) => {if(requirePass('appearance'))return;",
      );
      edit(
        'action: () => void runAction(() => applyPreferences({ cursorEnabled:',
        "action: () => !requirePass('cursor') && void runAction(() => applyPreferences({ cursorEnabled:",
      );
      edit(
        "if (!quiet() && focus.status() === 'off')",
        "if (member() && !quiet() && focus.status() === 'off')",
      );
      edit(
        'action: () => void runAction(() => applyPreferences({ cameraPreset: spec.id }',
        "action: () => !requirePass('appearance') && void runAction(() => applyPreferences({ cameraPreset: spec.id }",
      );
      edit(
        'if (import.meta.env.DEV && !isTauriRuntime) {\n    const { mountWorkbench }',
        'if (false) {\n    const { mountWorkbench }',
      );
      return client + "import {mountPet} from '/scripts/passport/pet.js';\n" + source;
    case 'focusPet.ts':
      edit(
        'async function tick() {',
        `let identity=owner();
 async function tick() {
 if(identity!==owner()){identity=owner();clock.command('stop',0,Date.now());hide();habits.forEach(configure)}
 if(!member()){bar.hidden=glow.hidden=true;scene.setFocused(false);return}`,
      );
      edit(
        'function command(action: Action) {',
        "function command(action: Action) { if(requirePass('focus'))return;",
      );
      return client + source;
    case 'focusCopy.ts':
      edit("'taenggeu.focus.' + field", "'lab.'+owner()+'.focus.' + field");
      return client + source;
    case 'recentSkins.ts':
      edit("const key = 'taenggeu.recentSkins';", '');
      edit('  try {', "  const key='lab.'+owner()+'.recent'; try {");
      return client + source;
    case 'TaenggeuScene.ts':
      edit(
        'this.crownAnchor = root.getObjectByName',
        'this.detachPin=attachPin(this.bodyGroup); this.crownAnchor = root.getObjectByName',
      );
      edit(
        'this.characterSlot.remove(this.activeModelRoot);',
        'this.detachPin?.(); this.characterSlot.remove(this.activeModelRoot);',
      );
      edit(
        "if (zone === 'head') this.onHeadStroke?.();",
        "if(zone==='head')affection(); if (zone === 'head') this.onHeadStroke?.();",
      );
      edit(
        'if (this.stateMachine.onDirectPet(zone)) {',
        "if (this.stateMachine.onDirectPet(zone)) {if(zone==='head')affection();",
      );
      edit(
        'const { expression, squish: blinkSquish }',
        'const lab=motion(isSleep||isPrivacy||matchMedia("(prefers-reduced-motion: reduce)").matches); let { expression, squish: blinkSquish }',
      );
      edit(
        'this.lastExpression = expression;',
        "if(lab.heart)expression='heart';this.lastExpression = expression;",
      );
      edit('leanX + snap.musicNod', 'leanX + lab.nod + snap.musicNod');
      edit('leanZ + snap.musicSway', 'leanZ + lab.sway + snap.musicSway');
      return "import {attachPin,motion,affection} from '/scripts/passport/pet.js';\n" + source;
  }
}
