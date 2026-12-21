import assert from "node:assert/strict";
import { test } from "node:test";
import { agentText } from "../src/agentText";
import { setLanguage } from "../src/i18n";

void test("agents' fixed texts are Japanese in Japanese, and unknown ones and model names stay", () => {
	setLanguage("ja");
	assert.equal(agentText("Xhigh"), "特高");
	assert.equal(agentText("Allow Once"), "今回だけ許可");
	assert.equal(agentText("Yes, and don't ask again for git commands"), "はい（git のコマンドは次から確認しない）");
	assert.equal(agentText("Opus 5.5"), "Opus 5.5");
	assert.equal(agentText("constructor"), "constructor");
	setLanguage("en");
	assert.equal(agentText("Xhigh"), "Xhigh");
});
