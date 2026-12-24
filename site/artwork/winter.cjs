// From the repo root, with ImageMagick 7 and @resvg/resvg-js 2.6.2 available:
// NODE_PATH="$(npm root)" node site/artwork/winter.cjs [a|b|c]
const {Resvg} = require('@resvg/resvg-js')
const {writeFileSync, mkdirSync} = require('node:fs')
const {execFileSync} = require('node:child_process')
const {homedir} = require('node:os')
const selected = process.argv[2] || 'a'
const out = 'site/public/icons/'
const proof = homedir() + '/orca/artifacts/taenggeu-winter'
mkdirSync(proof,{recursive:true})
mkdirSync(out,{recursive:true})
const base = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="2048" height="2048">
<defs>
  <linearGradient id="velvet" x2=".3" y2="1">
    <stop stop-color="#ff6252"/><stop offset=".65" stop-color="#ed3543"/><stop offset="1" stop-color="#bf1d39"/>
  </linearGradient>
  <g id="pom">
    <circle r="31" fill="#eab999"/>
    <circle cy="-3" r="30" fill="#fff"/>
    <path fill="#fff0e3" d="M-26 5Q1 23 26 -9A26 26 0 0 1 -26 5"/>
  </g>
  <g id="holly">
    <path fill="#13816a" d="M0 0Q-12 -17 -5 -32Q-23 -30 -36 -49Q-33 -27 -47 -19Q-30 -16 -30 -3Q-13 -9 0 0"/>
    <path fill="#095b50" d="M0 0L-31 -41Q-10 -22 0 0"/>
    <path fill="#20a572" d="M0 0Q4 -19 19 -22Q18 -6 52 -8Q34 5 39 20Q24 13 19 27Q14 11 0 0"/>
    <path fill="#106553" d="M0 0L40 -4Q18 5 0 0"/>
    <circle cx="-11" cy="6" r="11" fill="#c11938"/>
    <circle cx="8" cy="5" r="10" fill="#ef3445"/>
    <circle cy="-9" r="10" fill="#ff604a"/>
    <circle cx="-3" cy="-12" r="3" fill="#ffe3ab"/>
  </g>
</defs>
<rect x="36" y="36" width="440" height="440" rx="102" fill="#fff5cf"/>
<path fill="white" d="M256 84C179 84 130 185 130 275C130 378 182 426 256 426S382 378 382 275C382 185 333 84 256 84"/>
<path fill="#ffd45c" d="M139 350L195 374L256 342L317 374L373 350C356 399 313 426 256 426S156 399 139 350"/>
<path fill="none" stroke="#ffd45c" stroke-width="16" stroke-linecap="round" d="M314 142Q341 168 353 207"/>`
function cuff(d) {
  return `<path transform="translate(0 8)" fill="#f2c4a1" opacity=".55" d="${d}"/>
<path stroke="#f8dfc9" stroke-width="3" fill="white" d="${d}"/>`
}
const hats = {
  a: `<g transform="translate(0 10) rotate(-10 246 165)">
<path fill="url(#velvet)" d="M151 160Q164 111 195 93Q148 93 112 156C100 77 162 38 241 41Q317 43 354 160Z"/>
<path fill="#bd203a" d="M151 154Q165 110 207 86Q151 92 119 139Q148 109 169 111Z"/>
<path fill="none" stroke="#ff9983" stroke-width="9" stroke-linecap="round" d="M240 58Q276 59 295 82"/>
<use href="#pom" x="114" y="158"/>
${cuff('M148 133Q243 105 351 133C382 138 383 191 350 187Q245 163 150 187C117 194 114 142 148 133Z')}
<use href="#holly" transform="translate(326 155) rotate(-23)"/>
</g>`,
  b: `<g transform="translate(0 10)"><path fill="url(#velvet)" d="M141 143C181 29 283 19 359 95Q404 137 409 226Q382 170 347 162L324 198Z"/>
<path fill="#b41c39" d="M310 101Q375 144 400 204Q361 151 327 176Z"/>
<path fill="none" stroke="#ff9380" stroke-width="10" stroke-linecap="round" d="M192 95Q221 70 256 70"/>
<use href="#pom" transform="translate(408 235) scale(1.1)"/>
<g transform="rotate(14 245 164)">
${cuff('M125 155C133 111 341 112 364 149C383 180 358 200 335 193Q246 165 153 193Q117 199 125 155Z')}
<use href="#holly" transform="translate(164 164) rotate(-42)"/>
</g></g>`,
  c: `<g transform="translate(0 26) rotate(-29 213 122)">
<path fill="url(#velvet)" d="M135 119C156 62 217 2 285 58L316 96Q276 73 263 83L291 119Z"/>
<path fill="#c9213b" d="M233 58Q278 65 301 86L265 82L281 107Z"/>
<use href="#pom" transform="translate(315 97) scale(.77)"/>
${cuff('M139 101Q208 85 288 101C320 107 313 149 288 146Q215 132 138 146C109 149 109 109 139 101Z')}
</g>
<use href="#holly" transform="translate(307 363) rotate(-44) scale(1.13)"/>`
}
const magick = (...args) => execFileSync('magick',args)
const rows = []
for (const [name,hat] of Object.entries(hats)) {
  const svg = base + '\n' + hat + '\n</svg>\n'
  writeFileSync('site/artwork/winter-' + name + '.svg',svg)
  const png = new Resvg(svg).render().asPng()
  const master = proof + '/' + name + '.png'
  writeFileSync(master,png)
  const resize = size => [master,'-resize',size+'x'+size,'-strip','-depth','8']
  if (name === selected) {
    for (const [size,file] of [[16,'favicon-16'],[32,'favicon-32'],[180,'apple-touch-icon'],[192,'icon-192'],[512,'icon-512']]) {
      magick(...resize(size),'PNG32:'+out+file+'.png')
    }
    magick(master,'-strip','-define','icon:auto-resize=256,128,64,48,32,16','site/public/favicon.ico')
  }
  rows.push('(',...resize(400), '(', '-size','400x70','xc:#fffdf8','-gravity','center','-font','/System/Library/Fonts/Avenir Next.ttc','-pointsize','30','-fill','#154c42','-annotate','0',name.toUpperCase(),')',
    '(', ...[64,32,16].flatMap(size => ["(",...resize(size),")"]), '-background','#fffdf8','-gravity','center','+smush','24','-extent','400x100',')','-append',')')
}
magick(...rows,'+append','-background','#fffdf8','-alpha','remove','-bordercolor','#fffdf8','-border','30',proof+'/icons.png')
