/** Japanese when Obsidian is shown in Japanese, English otherwise. */
const en = {
	add: "Add",
	addImage: "Image",
	addNote: "Note",
	attachNote: "Attach a note",
	copy: "Copy",
	edit: "Edit",
	remove: "Remove",
	send: "Send",
	stop: "Stop",
	queue: "Queue",
	queuePlaceholder: "Queue a message",
	messagePlaceholder: "Message {agent}",
	sendNext: "Send next",
	thinking: "Thinking",
	working: "{agent} is working",
	agent: "Agent",
	agentLocked: "Start a new chat to use another agent",
	slashCommands: "Slash commands",
	addFiles: "Add files or photos",
	newChat: "New chat",
	conversations: "Conversations",
	noConversations: "No conversations yet",
	untitled: "Untitled",
	cannotList: "{agent} cannot list past conversations",
	continuing: "Continuing a past conversation",
	stopped: "Stopped",
	limitReached: "Stopped: limit reached",
	declined: "{agent} declined to continue",
	noImages: "{agent} does not accept images: {name} was not sent",
	imageTooLarge: "{name} is larger than 5 MB",
	noMatches: "No matches",
	commands: "Commands",
	settingsSection: "Settings",
	allowTool: "Allow this tool?",
	signInClaude: 'Sign in to Claude Code (run "claude auth login" once), then send again.',
	signInOther: "Sign in to {agent}, then send again.",
	needsLocalVault: "with Agent needs a vault on the local disk.",
	openChat: "Open chat",
	openWithAgent: "Open with Agent",
	found: "Found: {path}",
	notFound: "Not found",
	auto: "Auto",
	bundled: "Bundled",
	bundledWithAdapter: "Bundled with the adapter",
	nodeMissing: "Node.js not found. Install Node.js 22 or later, or set its path in the settings.",
	nodeNotAt: "Node.js not found at {path}",
	npxMissing: "npx not found next to {path}",
	claudeNotAt: "Claude Code not found at {path}",
	cursorMissing: "Cursor CLI not found. Install it (https://cursor.com/docs/cli/installation), or set its path in the settings.",
	agentExited: "Agent exited ({how})",
};

type Key = keyof typeof en;

const ja: Record<Key, string> = {
	add: "追加",
	addImage: "画像",
	addNote: "ノート",
	attachNote: "添付するノート",
	copy: "コピー",
	edit: "編集",
	remove: "外す",
	send: "送信",
	stop: "停止",
	queue: "あとで送る",
	queuePlaceholder: "次に送るメッセージ",
	messagePlaceholder: "{agent} にメッセージ",
	sendNext: "次を送る",
	thinking: "考えています",
	working: "{agent} が処理中です",
	agent: "エージェント",
	agentLocked: "別のエージェントにするには新しいチャットを始めてください",
	slashCommands: "スラッシュコマンド",
	addFiles: "ファイルまたは写真を追加",
	newChat: "新しいチャット",
	conversations: "会話の一覧",
	noConversations: "まだ会話はありません",
	untitled: "無題",
	cannotList: "{agent} は過去の会話を一覧にできません",
	continuing: "過去の会話の続きです",
	stopped: "停止しました",
	limitReached: "上限に達したので止まりました",
	declined: "{agent} が続きを断りました",
	noImages: "{agent} は画像を受け取れないため、{name} は送っていません",
	imageTooLarge: "{name} は 5 MB を超えています",
	noMatches: "見つかりません",
	commands: "コマンド",
	settingsSection: "設定",
	allowTool: "このツールを許可しますか？",
	signInClaude: "Claude Code にログインしてから（一度だけ「claude auth login」を実行）、もう一度送ってください。",
	signInOther: "{agent} にログインしてから、もう一度送ってください。",
	needsLocalVault: "with Agent はローカルディスク上の Vault でだけ使えます。",
	openChat: "チャットを開く",
	openWithAgent: "with Agent を開く",
	found: "見つかりました: {path}",
	notFound: "見つかりません",
	auto: "自動",
	bundled: "同梱",
	bundledWithAdapter: "アダプターに同梱のもの",
	nodeMissing: "Node.js が見つかりません。Node.js 22 以降を入れるか、設定で場所を指定してください。",
	nodeNotAt: "{path} に Node.js が見つかりません",
	npxMissing: "{path} の隣に npx が見つかりません",
	claudeNotAt: "{path} に Claude Code が見つかりません",
	cursorMissing: "Cursor CLI が見つかりません。インストールする（https://cursor.com/docs/cli/installation）か、設定で場所を指定してください。",
	agentExited: "エージェントが終了しました（{how}）",
};

let current = "en";

/** Set by the plugin from Obsidian's language. Kept out of this file so scripts can use it without Obsidian. */
export function setLanguage(language: string): void {
	current = language;
}

function language(): string {
	return current;
}

export function t(key: Key, vars: Record<string, string> = {}): string {
	const table: Record<Key, string> = language().startsWith("ja") ? ja : en;
	return table[key].replace(/\{(\w+)\}/g, (_, name: string) => vars[name] ?? "");
}
