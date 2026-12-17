interface PublicProfileResponse {
  nickname: string;
  shareCode: string;
  memberSince: string;
  stats: {
    activeDays: number;
    seconds: number;
    keyPresses: number;
    mouseClicks: number;
    focusSessions: number;
  };
  achievements: Array<{ id: string; unlockedOn: string }>;
  collectionCount: number;
  appearance: { activePreset: string } | null;
}

const ACHIEVEMENT_NAMES: Record<string, string> = {
  'first-day': '初次见面',
  'together-hour': '陪伴一小时',
  'together-ten-hours': '十小时搭档',
  'keyboard-1000': '千次敲击',
  'mouse-500': '五百次点击',
  'active-seven-days': '七日同行',
  'focus-first': '首次专注',
  'focus-ten': '十次专注',
  'album-letter-to-myself': 'Letter To Myself 彩蛋',
  'album-weekend': 'Weekend 彩蛋',
  'album-unspecial': 'Unspecial 彩蛋',
  'workshop-first-save': '首次保存方案',
  'workshop-first-export': '首次导出皮肤包',
  'pet-bond-50': '五十次贴贴互动',
};

function formatHours(seconds: number): string {
  const hours = seconds / 3600;
  return hours >= 1 ? `${hours.toFixed(1)} 小时` : `${Math.max(1, Math.round(seconds / 60))} 分钟`;
}

function escapeText(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] || ch));
}

async function main(): Promise<void> {
  const root = document.getElementById('wall-root')!;
  const params = new URLSearchParams(location.search);
  const code = (params.get('code') || '').trim().toLowerCase();
  if (!code) {
    root.innerHTML = '<p class="wall-empty">缺少名片编号（请使用 ?code=你的名片编号 访问）。</p>';
    return;
  }

  try {
    const res = await fetch(`/api/u/${encodeURIComponent(code)}`);
    if (!res.ok) {
      root.innerHTML = '<p class="wall-empty">未找到该公开泰蛋成就墙，可能已被持证人关闭。</p>';
      return;
    }
    const data = (await res.json()) as PublicProfileResponse;
    const badgeItems = data.achievements
      .map(
        (item) =>
          `<li class="wall-badge"><strong>${escapeText(ACHIEVEMENT_NAMES[item.id] || item.id)}</strong><small>解锁于 ${escapeText(item.unlockedOn)}</small></li>`,
      )
      .join('');

    root.innerHTML = `
      <header class="wall-head">
        <h1>${escapeText(data.nickname)} 的泰蛋名片</h1>
        <span class="wall-meta">持证起始：${escapeText(data.memberSince)} · 编号 ${escapeText(data.shareCode)}</span>
      </header>
      <section class="wall-stats">
        <div class="wall-stat"><strong>${data.stats.activeDays} 天</strong><span>累计陪伴天数</span></div>
        <div class="wall-stat"><strong>${formatHours(data.stats.seconds)}</strong><span>累计陪伴时长</span></div>
        <div class="wall-stat"><strong>${data.stats.keyPresses.toLocaleString()}</strong><span>键盘敲击</span></div>
        <div class="wall-stat"><strong>${data.collectionCount} 件</strong><span>已收藏饰品</span></div>
      </section>
      <section>
        <h2>已解锁成就（${data.achievements.length}）</h2>
        ${badgeItems ? `<ul class="wall-badges">${badgeItems}</ul>` : '<p class="wall-empty">还没有公开的成就记录。</p>'}
      </section>
    `;
  } catch {
    root.innerHTML = '<p class="wall-empty">加载失败，请稍后重试。</p>';
  }
}

void main();
