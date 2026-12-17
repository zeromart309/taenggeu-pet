import { handleError, json, optionsResponse } from '../_lib/cloud.js';

const DEFAULT_EVENTS = {
  schemaVersion: 1,
  updatedAt: '2026-12-17T00:00:00Z',
  events: [
    {
      id: 'taenggeu-passport-launch',
      title: {
        'zh-CN': '泰蛋通行证启航纪念',
        en: 'Taenggeu Passport Launch',
        ko: '탱구 패스포트 출시 기념',
        ja: 'テングパスポート開始記念',
      },
      description: {
        'zh-CN': '开启泰蛋通行证云同步或输入纪念兑换码即可解锁限定记录。',
        en: 'Enable Taenggeu Passport cloud sync or redeem a celebration code.',
        ko: '탱구 패스포트 클라우드 동기화를 켜거나 기념 코드를 입력하세요.',
        ja: 'テングパスポートのクラウド同期を有効にするか記念コードを入力します。',
      },
      kind: 'code',
      active: true,
    },
  ],
};

export async function onRequestOptions({ request }) {
  return optionsResponse(request);
}

export async function onRequestGet({ request, env }) {
  try {
    if (env?.RELEASES_BUCKET) {
      const object = await env.RELEASES_BUCKET.get('events/catalog.json');
      if (object) {
        const text = await object.text();
        return new Response(text, {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'public, max-age=300',
            'Access-Control-Allow-Origin': request.headers.get('Origin') || '*',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }
    }
    return json(DEFAULT_EVENTS, 200, request, { 'Cache-Control': 'public, max-age=300' });
  } catch (error) {
    return handleError(error, request);
  }
}
