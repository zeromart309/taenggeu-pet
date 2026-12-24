// Edit SITE_CONFIG to customize your handle, links, and TaenggeuPet URL before deploying.
const SITE_CONFIG = {
  roleKo: '사원',
  roleEn: '/ DEV',
  nameSpaced: 'SIMON',
  fullName: 'Simon Luo',
  taenggeuUrl: 'https://taenggeu.zeromart.cc.cd',
  attributionUrl: 'https://zeromart.cc.cd',
  accounts: [
    { label: 'GitHub', href: 'https://github.com/zeromart309' },
    { label: 'Email', href: 'mailto:zeromart309@gmail.com' },
  ],
};

const I18N = {
  'zh-CN': {
    heroCaption: 'TaenggeuPet 开发归属署名 · 灵感来自金泰妍《Unspecial》Zero Mart 预告彩蛋',
    flipBadge: '翻面查看条码',
    flipBack: '翻回正面',
    receiptTitle: '归属小票 · ATTRIBUTION RECEIPT',
    labelMaker: '归属作者',
    labelProduct: '出品项目',
    productSub: '泰蛋 3D 桌面打字伴侣',
    labelEasterEgg: '视觉彩蛋',
    easterEggValue: '致敬 TAEYEON 4th Album《Unspecial》Zero Mart 员工牌',
    labelAccounts: '关联账号',
    statusText: '营业状态 · STOCKED & MAINTAINED',
    kitSummary: '品牌头像套件 & 泰蛋官网页脚版权代码',
    kitExpand: '展开查看 / 下载',
    kitNote: '所有图形均提供无损矢量 SVG 与高清 PNG，头像已针对主流平台圆形裁切做安全居中。',
    circlePreview: '模拟圆形头像裁切',
    assetBadgeTitle: '迷你工牌头像 (1:1)',
    assetEmblemTitle: '纯徽标头像 (1:1)',
    assetBannerTitle: '主页 / 社交横幅 (3:1)',
    snippetTitle: '泰蛋官网版权信息处 · 挂件预览与代码',
    snippetDesc: '后续可直接放进 TaenggeuPet 官网 <footer> 版权区，点击即跳转至本页。',
    copyHtml: '复制 HTML',
    copiedHtml: '已复制',
    disclaimer: 'TaenggeuPet 原创开源作者归属站 · Zero Mart 视觉风格致敬金泰妍《Unspecial》，非 SM Entertainment 官方站点',
  },
  en: {
    heroCaption: 'Maker attribution for TaenggeuPet · An Unspecial Zero Mart Easter egg',
    flipBadge: 'Flip for barcode',
    flipBack: 'Flip to front',
    receiptTitle: 'ATTRIBUTION RECEIPT',
    labelMaker: 'Maker',
    labelProduct: 'Project',
    productSub: '3D Desktop Typing Companion',
    labelEasterEgg: 'Easter Egg',
    easterEggValue: 'Homage to TAEYEON 4th Album "Unspecial" Zero Mart name tag',
    labelAccounts: 'Accounts',
    statusText: 'STATUS · STOCKED & MAINTAINED',
    kitSummary: 'Avatar Kit & TaenggeuPet Footer Copyright Snippet',
    kitExpand: 'View / Download',
    kitNote: 'Includes crisp vector SVGs and 1024px/1500px PNGs, centered safely for circular profile crops.',
    circlePreview: 'Preview circle crop',
    assetBadgeTitle: 'Mini Nameplate Avatar (1:1)',
    assetEmblemTitle: 'Emblem Avatar (1:1)',
    assetBannerTitle: 'Profile Header Banner (3:1)',
    snippetTitle: 'TaenggeuPet Footer Attribution Snippet',
    snippetDesc: 'Drop this into TaenggeuPet website <footer> later to link back here.',
    copyHtml: 'Copy HTML',
    copiedHtml: 'Copied',
    disclaimer: 'Independent creator attribution for TaenggeuPet · Zero Mart visual homage to TAEYEON "Unspecial", unofficial fan tribute',
  },
  ko: {
    heroCaption: 'TaenggeuPet 개발자 귀속 페이지 · 태연《Unspecial》제로마트 티저 오마주',
    flipBadge: '뒷면 바코드 보기',
    flipBack: '앞면으로 돌리기',
    receiptTitle: '귀속 영수증 · ATTRIBUTION RECEIPT',
    labelMaker: '제작자',
    labelProduct: '프로젝트',
    productSub: '탱그 3D 데스크톱 타이핑 친구',
    labelEasterEgg: '이스터 에그',
    easterEggValue: '태연 정규 4집《Unspecial》제로마트 명찰 오마주',
    labelAccounts: '연결 계정',
    statusText: '영업 상태 · STOCKED & MAINTAINED',
    kitSummary: '프로필 아바타 키트 & 탱그 공식 홈페이지 푸터 코드',
    kitExpand: '펼쳐보기 / 다운로드',
    kitNote: '무손실 SVG와 고해상도 PNG를 함께 제공하며, 원형 프로필 크롭에 안전하게 정렬되어 있습니다.',
    circlePreview: '원형 크롭 미리보기',
    assetBadgeTitle: '미니 명찰 아바타 (1:1)',
    assetEmblemTitle: '엠블럼 아바타 (1:1)',
    assetBannerTitle: '프로필 배너 (3:1)',
    snippetTitle: '탱그 홈페이지 카피라이트 푸터 위젯',
    snippetDesc: '추후 TaenggeuPet 웹사이트 <footer>에 바로 붙여넣어 본 페이지로 연결할 수 있습니다.',
    copyHtml: 'HTML 복사',
    copiedHtml: '복사됨',
    disclaimer: 'TaenggeuPet 크리에이터 귀속 페이지 · 태연《Unspecial》오마주 팬 프로젝트이며 SM Entertainment 공식 사이트가 아닙니다',
  },
};

let currentLang = 'zh-CN';

function applyConfig() {
  document.querySelectorAll('[data-config]').forEach((el) => {
    const key = el.getAttribute('data-config');
    if (key && key in SITE_CONFIG) {
      el.textContent = String(SITE_CONFIG[key]);
    }
  });

  const taengLink = document.getElementById('link-taenggeupet');
  if (taengLink) taengLink.href = SITE_CONFIG.taenggeuUrl;

  const accountHost = document.getElementById('account-links');
  if (accountHost) {
    accountHost.innerHTML = '';
    SITE_CONFIG.accounts.forEach(({ label, href }) => {
      const a = document.createElement('a');
      a.className = 'link-chip';
      a.href = href;
      if (!href.startsWith('mailto:')) {
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
      }
      a.textContent = `${label} ↗`;
      accountHost.appendChild(a);
    });
  }

  const snippet = `<a
  class="zeromart-credit"
  href="${SITE_CONFIG.attributionUrl}"
  target="_blank"
  rel="noopener noreferrer"
  aria-label="Made by ZERO MART · 사원 / DEV · ${SITE_CONFIG.nameSpaced}"
>
  <img src="/assets/badge-footer.svg" width="180" height="30" alt="ZERO MART · 사원 ${SITE_CONFIG.nameSpaced}" />
</a>`;
  const codeEl = document.getElementById('footer-snippet-code');
  if (codeEl) codeEl.textContent = snippet;
}

function setLanguage(lang) {
  currentLang = lang in I18N ? lang : 'zh-CN';
  document.documentElement.lang = currentLang;
  const dict = I18N[currentLang];

  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (key && key in dict) {
      el.textContent = dict[key];
    }
  });

  document.querySelectorAll('.lang-switch button').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.lang === currentLang));
  });

  updateFlipLabel();
}

const badgeEl = document.getElementById('acrylic-badge');
const flipBtn = document.getElementById('flip-trigger');

function updateFlipLabel() {
  if (!badgeEl || !flipBtn) return;
  const flipped = badgeEl.classList.contains('is-flipped');
  flipBtn.textContent = flipped ? I18N[currentLang].flipBack : I18N[currentLang].flipBadge;
}

function toggleFlip() {
  if (!badgeEl) return;
  const flipped = badgeEl.classList.toggle('is-flipped');
  badgeEl.setAttribute('aria-pressed', String(flipped));
  updateFlipLabel();
}

if (badgeEl) {
  badgeEl.addEventListener('click', toggleFlip);
  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    badgeEl.addEventListener('pointermove', (event) => {
      if (badgeEl.classList.contains('is-flipped')) return;
      const rect = badgeEl.getBoundingClientRect();
      const nx = (event.clientX - rect.left) / rect.width - 0.5;
      const ny = (event.clientY - rect.top) / rect.height - 0.5;
      badgeEl.style.setProperty('--rx', `${(-ny * 8).toFixed(2)}deg`);
      badgeEl.style.setProperty('--ry', `${(nx * 10).toFixed(2)}deg`);
    });
    badgeEl.addEventListener('pointerleave', () => {
      badgeEl.style.setProperty('--rx', '0deg');
      badgeEl.style.setProperty('--ry', '0deg');
    });
  }
}

if (flipBtn) {
  flipBtn.addEventListener('click', toggleFlip);
}

document.querySelectorAll('.lang-switch button').forEach((btn) => {
  btn.addEventListener('click', () => setLanguage(btn.dataset.lang || 'zh-CN'));
});

const circleToggle = document.getElementById('circle-preview-toggle');
if (circleToggle) {
  circleToggle.addEventListener('change', () => {
    document.querySelectorAll('[data-circle-target]').forEach((el) => {
      el.classList.toggle('is-circle', circleToggle.checked);
    });
  });
}

const copyBtn = document.getElementById('copy-snippet-btn');
const codeEl = document.getElementById('footer-snippet-code');
if (copyBtn && codeEl) {
  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(codeEl.textContent || '');
      copyBtn.textContent = I18N[currentLang].copiedHtml;
      window.setTimeout(() => {
        copyBtn.textContent = I18N[currentLang].copyHtml;
      }, 1800);
    } catch {
      // Fallback: select text inside code block
      const range = document.createRange();
      range.selectNodeContents(codeEl);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
  });
}

applyConfig();
setLanguage('zh-CN');
