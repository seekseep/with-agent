import type { SessionConfigOption, SessionConfigSelectOption } from "@agentclientprotocol/sdk";

/** The choices of a select setting, with groups flattened. */
export function selectChoices(option: SessionConfigOption): SessionConfigSelectOption[] {
	if (option.type !== "select") return [];
	const out: SessionConfigSelectOption[] = [];
	for (const entry of option.options) {
		if ("group" in entry) out.push(...entry.options);
		else out.push(entry);
	}
	return out;
}

/** Settings shown as dropdowns in the composer; the rest are in the "/" menu. */
export const TOOLBAR_CATEGORIES = ["model", "thought_level", "mode"];
