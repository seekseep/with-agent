import { isJapanese } from "./i18n";

/**
 * Japanese for the fixed texts that agents send in English: settings, their choices, sign-ins and permission
 * buttons. Product names stay as they are, and so does any text that is not listed here.
 */
const JA: Record<string, string> = {
	// Names of settings
	Model: "モデル",
	Effort: "思考の深さ",
	"Reasoning effort": "思考の深さ",
	Mode: "許可モード",
	"Fast mode": "高速モード",
	Speed: "速さ",
	"Collaboration mode": "進め方",
	// Models
	"Default (recommended)": "標準（おすすめ）",
	"For complex work and everyday tasks": "複雑な作業から普段の作業まで",
	"For your toughest challenges": "特に難しい課題に",
	"Most efficient for simpler tasks": "簡単な作業を効率よく",
	"Fastest for quick answers": "すばやい返事に",
	// Effort
	Default: "標準",
	Low: "低",
	Medium: "中",
	High: "高",
	Xhigh: "特高",
	Max: "最大",
	Ultra: "ウルトラ",
	"Fast responses with lighter reasoning": "軽く考えて、すばやく返す",
	"Balances speed and reasoning depth for everyday tasks": "速さと深さのバランスがよく、普段の作業向き",
	"Greater reasoning depth for complex problems": "複雑な問題をより深く考える",
	"Extra high reasoning depth for complex problems": "複雑な問題をさらに深く考える",
	"Maximum reasoning depth for the hardest problems": "特に難しい問題を最も深く考える",
	"Maximum reasoning with automatic task delegation": "最も深く考え、作業を自動で分担する",
	// Speed and other switches
	On: "オン",
	Off: "オフ",
	Standard: "標準",
	Fast: "高速",
	Ultrafast: "超高速",
	"Default speed, normal usage": "標準の速さと使用量",
	// Modes
	Manual: "毎回確認",
	"Always ask before making changes": "変更する前に必ず確認する",
	"Accept edits": "編集を自動で許可",
	"Automatically accept all file edits": "ファイルの編集はすべて自動で許可する",
	Plan: "計画",
	"Create a plan before making changes": "変更する前に計画を立てる",
	"Plan before making changes": "変更する前に計画を立てる",
	Auto: "自動",
	"Claude handles permission decisions": "許可するかどうかを Claude が判断する",
	"Bypass permissions": "確認なし",
	"Accepts all permissions": "すべて確認せずに許可する",
	"Read-only": "読み取りのみ",
	"Requires approval to edit files and access the internet.": "ファイルの編集とインターネットの利用には許可が必要",
	"Workspace access": "作業フォルダのみ",
	"Edit workspace files; ask before writing outside the workspace or accessing the network.":
		"作業フォルダの中は編集し、外への書き込みとネットワークの利用は確認する",
	"Auto review": "自動で確認",
	"Only ask for actions detected as potentially unsafe": "危険かもしれない操作だけ確認する",
	"Full access": "フルアクセス",
	"Unrestricted access to the internet and any file on your computer":
		"インターネットとパソコン内のすべてのファイルを制限なく使う",
	// Sign-ins
	"Claude Subscription": "Claude のサブスクリプション",
	"Log in with Google": "Google でログイン",
	// Permission buttons
	Yes: "はい",
	No: "いいえ",
	Allow: "許可",
	"Allow once": "今回だけ許可",
	"Always allow": "常に許可",
	Reject: "拒否",
	"Yes, auto-accept edits": "はい（編集は自動で許可）",
	"Yes, allow all edits during this session": "はい（この会話の間は編集をすべて許可）",
	"Yes, manually approve edits": "はい（編集は毎回確認）",
	"Yes, and use auto mode": "はい（自動モードにする）",
	"Yes, and bypass permissions": "はい（以後は確認なし）",
	"Yes, implement this plan": "はい、この計画で進める",
	"No, and tell Codex what to do differently": "いいえ、別の指示を出す",
};

const LOWER = new Map(Object.entries(JA).map(([en, ja]) => [en.toLowerCase(), ja]));

/** The text in Obsidian's language when there is a translation, otherwise as the agent sent it. */
export function agentText(text: string): string {
	if (!isJapanese()) return text;
	const known = LOWER.get(text.trim().toLowerCase());
	if (known) return known;
	const session = /^Yes, allow all (.+?) during this session$/i.exec(text.trim());
	if (session) return `はい（この会話の間は ${session[1]} をすべて許可）`;
	const again = /^Yes, and don't ask again for (.+?)( commands)?$/.exec(text);
	if (again) return `はい（${again[1]}${again[2] ? " のコマンド" : ""}は次から確認しない）`;
	return text;
}

const TITLE_VERBS: Record<string, string> = { Write: "書き込む", Edit: "編集する", Read: "読む" };

/** A tool call's title, such as "Edit notes.md", in Obsidian's language: the verb is translated, the file name kept. */
export function toolTitle(title: string): string {
	if (!isJapanese()) return title;
	const match = /^(Write|Edit|Read)\s+(.+)$/.exec(title.trim());
	if (match?.[1] && match[2]) return `${match[2]} を${TITLE_VERBS[match[1]]}`;
	return agentText(title);
}
