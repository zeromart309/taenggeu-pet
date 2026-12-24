import type { Language } from "../../../src/i18n";

// Keep the same column order as the shared site messages.
const rows = {
  title: ["意见反馈", "Feedback", "의견 보내기", "フィードバック"],
  intro: [
    "使用泰蛋时遇到了什么问题？也欢迎分享你的想法。",
    "Having trouble with TaenggeuPet? Tell us what happened or share an idea.",
    "탱그를 쓰면서 불편했던 점이나 좋은 아이디어가 있다면 들려주세요.",
    "TaenggeuPet を使っていて困ったことや、改善のアイデアをお聞かせください。",
  ],
  preview: [
    "仅限本地预览 · 反馈不会保存或发送。",
    "Local preview only · Your feedback won’t be saved or sent.",
    "로컬 미리보기 전용 · 의견은 저장되거나 전송되지 않습니다.",
    "ローカルプレビュー専用 · 内容は保存も送信もされません。",
  ],
  category: ["反馈类型", "Category", "유형", "種類"],
  issue: ["遇到问题", "Report a problem", "문제 신고", "不具合の報告"],
  suggestion: ["改进建议", "Suggest an idea", "개선 제안", "改善の提案"],
  other: ["其他", "Other", "기타", "その他"],
  message: ["反馈内容（必填）", "Message (required)", "내용 (필수)", "内容（必須）"],
  hint: [
    "如果遇到问题，请描述操作步骤、预期结果和实际情况。",
    "For a problem, include the steps you took, what you expected and what happened.",
    "문제가 발생했다면 어떤 작업을 했는지, 예상한 결과와 실제 결과가 어땠는지 알려주세요.",
    "不具合の場合は、操作手順、期待した結果、実際に起きたことをお書きください。",
  ],
  warning: [
    "请勿填写密码、验证码、通行证口令等敏感信息。",
    "Keep passwords, verification codes, Passport sign-in codes and other sensitive details out of your message.",
    "비밀번호, 인증 코드, 여권 비밀 코드 등 민감한 정보는 입력하지 마세요.",
    "パスワード、認証コード、パスポートの秘密コードなどの機密情報は入力しないでください。",
  ],
  email: ["回复邮箱（选填）", "Email for replies (optional)", "답변 받을 이메일 (선택)", "返信用メールアドレス（任意）"],
  notice: [
    "提交后，我们会保存反馈和你提供的邮箱，用于处理和回复。本站使用 Cloudflare Turnstile 防止滥用。",
    "We store your feedback and any email you provide to review your message and reply. We use Cloudflare Turnstile to prevent abuse.",
    "의견 검토와 답변을 위해 보내신 내용과 입력하신 이메일 주소를 저장합니다. 악용 방지를 위해 Cloudflare Turnstile을 사용합니다.",
    "内容の確認と返信のため、送信されたご意見とご記入のメールアドレスを保存します。不正利用の防止に Cloudflare Turnstile を使用します。",
  ],
  send: ["提交反馈", "Send feedback", "보내기", "送信する"],
  simulate: ["模拟提交", "Simulate submission", "전송 테스트", "送信を試す"],
  sending: ["正在提交…", "Sending…", "전송 중…", "送信中…"],
  verifying: ["正在验证…", "Verifying…", "확인 중…", "認証中…"],
  reload: ["重新验证", "Retry verification", "다시 인증", "再認証"],
  verifyError: [
    "验证未完成，请重试。", "Verification didn’t finish. Please try again.",
    "인증이 완료되지 않았습니다. 다시 시도해 주세요.", "認証が完了しませんでした。もう一度お試しください。",
  ],
  invalidMessage: [
    "请填写 1–2000 个字符，不能全是空格。", "Enter 1–2,000 characters, including at least one non-space character.",
    "공백만 입력할 수 없습니다. 1~2,000자로 작성해 주세요.", "空白以外の文字を含め、1～2,000文字で入力してください。",
  ],
  invalidEmail: [
    "请检查邮箱格式，或留空。", "Check your email address or leave it blank.",
    "이메일 주소를 확인하거나 비워 두세요.", "メールアドレスを確認するか、空欄にしてください。",
  ],
  invalid: [
    "请检查反馈内容和邮箱后重试。", "Check your message and email, then try again.",
    "내용과 이메일을 확인한 후 다시 시도해 주세요.", "内容とメールアドレスを確認して、もう一度お試しください。",
  ],
  limited: [
    "提交过于频繁，请稍后再试。", "Too many attempts. Please wait before trying again.",
    "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.", "送信回数が多すぎます。しばらくしてからお試しください。",
  ],
  unavailable: [
    "暂时无法确认提交结果。草稿仍在本页，请稍后重试。",
    "We couldn’t confirm delivery. Your draft is still on this page. Please try again later.",
    "전송 여부를 확인할 수 없습니다. 작성한 내용은 이 페이지에 남아 있습니다. 잠시 후 다시 시도해 주세요.",
    "送信を確認できませんでした。入力内容はこのページに残っています。しばらくしてからお試しください。",
  ],
  thanks: ["感谢你的反馈！", "Thanks for your feedback!", "의견을 보내 주셔서 감사합니다!", "ご意見ありがとうございます！"],
  simulated: ["模拟提交成功", "Simulation complete", "전송 테스트 완료", "送信テスト完了"],
  receipt: [
    "我们已收到反馈，请保留这个反馈编号。", "We received your message. Keep this feedback ID for your records.",
    "의견이 접수되었습니다. 아래 접수 번호를 보관해 주세요.", "受け付けました。以下の受付番号を保管してください。",
  ],
  copyId: ["复制编号", "Copy ID", "번호 복사", "受付番号をコピー"],
  copied: ["已复制", "Copied", "복사됨", "コピーしました"],
} satisfies Record<string, [string, string, string, string]>;

const column = { "zh-CN": 0, en: 1, ko: 2, ja: 3 } satisfies Record<Language, number>;
export type FeedbackKey = keyof typeof rows;
export function feedbackText(locale: Language, key: FeedbackKey) {
  return rows[key][column[locale]];
}
