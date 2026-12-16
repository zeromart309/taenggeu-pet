import type { Language } from '../i18n';
import { defaults, type Habit } from '../state/focus';

export const copy = {
  'zh-CN': {
    focus:'专注', custom:'自定义', toggle:'暂停 / 继续', stop:'结束', unit:'分钟',
    water:'喝水', stretch:'久坐', eyes:'护眼', later:'10 分钟后', complete:'专注完成！辛苦啦，来歇一会儿吧 ♡',
    prompts:['陪我喝一小口水吧～','一起站起来伸个懒腰吧～','看看窗外，让眼睛休息一下吧～'],
    done:['喝啦','活动啦','休息啦'],
  },
  en: {
    focus:'Focus', custom:'Custom', toggle:'Pause / Resume', stop:'End', unit:'min',
    water:'Water', stretch:'Stretch', eyes:'Eye rest', later:'In 10 min', complete:'You did it! Let’s take a little break ♡',
    prompts:['Have a sip of water with me?','Let’s get up for a cozy stretch.','Look out the window and rest your eyes.'],
    done:['Had a sip','Stretched','Rested'],
  },
  ko: {
    focus:'집중', custom:'직접 설정', toggle:'일시정지 / 계속', stop:'종료', unit:'분',
    water:'물 마시기', stretch:'스트레칭', eyes:'눈 휴식', later:'10분 뒤', complete:'집중 끝! 수고했어, 잠깐 쉬자 ♡',
    prompts:['나랑 물 한 모금 마실래?','같이 일어나서 기지개 켜자~','창밖을 보며 눈도 좀 쉬게 해 주자~'],
    done:['마셨어','움직였어','쉬었어'],
  },
  ja: {
    focus:'集中', custom:'カスタム', toggle:'一時停止 / 再開', stop:'終了', unit:'分',
    water:'水分補給', stretch:'ストレッチ', eyes:'目の休憩', later:'10分後', complete:'集中できたね！おつかれさま、ひと休みしよう ♡',
    prompts:['一緒にお水をひと口どう？','立ち上がって、のびをしよう～','窓の外を眺めて、目を休めよう～'],
    done:['飲んだよ','動いたよ','休んだよ'],
  },
} satisfies Record<Language, unknown>;

export type Field = Habit | 'custom';
export function preference(field: Field) {
  const key = 'taenggeu.focus.' + field;
  const value = Number(localStorage.getItem(key));
  return {
    key,
    minutes: Number.isInteger(value) && value >= 1 && value <= 240 ? value : field === 'custom' ? 30 : defaults[field],
    enabled: localStorage.getItem(key + '.enabled') === 'true',
  };
}
