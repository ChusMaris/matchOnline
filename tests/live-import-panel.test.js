import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../src/content/live-import.js", import.meta.url), "utf8");

class Element {
    constructor(tagName) {
        this.tagName = tagName;
        this.children = [];
        this.listeners = {};
    }

    append(...nodes) {
        this.children.push(...nodes);
    }

    addEventListener(type, listener) {
        this.listeners[type] = listener;
    }

    setAttribute() {}

    querySelector(selector) {
        const id = selector.slice(1);
        const pending = [...this.children];
        while (pending.length) {
            const element = pending.shift();
            if (element.id === id) return element;
            pending.push(...element.children);
        }
        return null;
    }

    get elements() {
        return {
            namedItem: name => {
                const pending = [...this.children];
                while (pending.length) {
                    const element = pending.shift();
                    if (element.name === name) return element;
                    pending.push(...element.children);
                }
                return null;
            }
        };
    }
}

test("builds the editable import panel with all metadata inputs", () => {
    const start = source.indexOf("function createImportPanel()");
    const end = source.indexOf("function ensureLiveImportPanel()", start);
    assert.notEqual(start, -1);
    assert.notEqual(end, -1);

    const document = { createElement: tagName => new Element(tagName) };
    const panel = runInNewContext(
        `${source.slice(start, end)}\ncreateImportPanel()`,
        {
            document,
            LIVE_IMPORT_PANEL_ID: "matchonline-live-import",
            metadataFieldNames: ["temporada", "categoria", "competicion", "jornada"]
        }
    );

    assert.ok(panel.querySelector("#matchonline-import-fields"));
    for (const name of ["temporada", "categoria", "competicion", "jornada"]) {
        assert.ok(panel.querySelector("#matchonline-import-form").elements.namedItem(name));
    }
    assert.equal(panel.querySelector("#matchonline-import-form").elements.namedItem("intervalo"), null);
    assert.equal(panel.querySelector("#matchonline-import-cancel").hidden, true);
});

test("hides and disables fields while importing, then restores them on cancel", () => {
    const start = source.indexOf("function updateImportPanel(");
    const end = source.indexOf("function addActivityEntry(", start);
    assert.notEqual(start, -1);
    assert.notEqual(end, -1);

    const input = { disabled: false };
    const fields = { hidden: false, querySelectorAll: () => [input] };
    const summaryLines = [{}, {}];
    const startButton = {};
    const cancelButton = {};
    const statusNode = {};
    const lastResultNode = {};
    const logList = {
        children: [],
        scrollTop: 0,
        scrollHeight: 0,
        clientHeight: 100,
        replaceChildren(...children) {
            this.children = children;
            this.scrollHeight = children.length * 20;
        }
    };
    const errorNode = {};
    const elements = new Map([
        ["#matchonline-import-fields", fields],
        ["#matchonline-import-summary", { hidden: true }],
        ["#matchonline-import-start", startButton],
        ["#matchonline-import-cancel", cancelButton],
        ["#matchonline-import-status", statusNode],
        ["#matchonline-import-last-result", lastResultNode],
        ["#matchonline-import-log", logList],
        ["#matchonline-import-error", errorNode]
    ]);
    const panel = {
        querySelector: selector => elements.get(selector),
        querySelectorAll: () => summaryLines
    };
    const css = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
    const applyState = runInNewContext(
        `${source.slice(start, end)}\nstate => updateImportPanel(panel, state)`,
        {
            panel,
            document: { createElement: tagName => new Element(tagName) },
            currentState: null,
            directMatchId: "12345",
            storageKey: "liveImport:1:12345",
            showImportError: (_panel, message) => { errorNode.textContent = message; }
        }
    );

    const activityLog = Array.from({ length: 25 }, (_, index) => ({
        at: new Date(Date.UTC(2026, 0, 1, 0, 0, index, index)).toISOString(),
        message: `log ${index}`
    }));
    applyState({ active: true, status: "active", metadata: {}, activityLog });
    assert.equal(fields.hidden, true);
    assert.equal(input.disabled, true);
    assert.equal(elements.get("#matchonline-import-summary").hidden, false);
    assert.doesNotMatch(summaryLines[1].textContent, /Cada/);
    assert.equal(startButton.hidden, true);
    assert.equal(cancelButton.hidden, false);
    assert.equal(logList.children.length, 25);
    assert.match(logList.children[0].textContent, /log 0$/);
    assert.match(logList.children[24].textContent, /log 24$/);
    assert.equal(logList.scrollTop, logList.scrollHeight);
    assert.ok(logList.children[24].textContent.includes(
        new Date(activityLog[24].at).toLocaleTimeString(undefined, {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            fractionalSecondDigits: 3
        })
    ));

    logList.scrollTop = 100;
    const extendedLog = [
        ...activityLog,
        { at: new Date().toISOString(), message: "log 25" }
    ];
    applyState({ active: true, status: "active", metadata: {}, activityLog: extendedLog });
    assert.equal(logList.children.length, 26);
    assert.equal(logList.scrollTop, 100);
    assert.match(logList.children[25].textContent, /log 25$/);

    applyState({ active: false, status: "inactive" });
    assert.equal(fields.hidden, false);
    assert.equal(input.disabled, false);
    assert.equal(elements.get("#matchonline-import-summary").hidden, true);
    assert.equal(startButton.hidden, false);
    assert.equal(cancelButton.hidden, true);
    assert.match(css, /#matchonline-live-import #matchonline-import-fields\[hidden\][\s\S]*?display:\s*none\s*!important/);
    assert.match(css, /#matchonline-import-log[\s\S]*?overflow-y:\s*auto/);
    assert.match(css, /#matchonline-import-log li[\s\S]*?white-space:\s*normal/);
});

test("keeps all import activity when appending an entry", () => {
    const start = source.indexOf("function addActivityEntry(");
    const end = source.indexOf("async function loadImportContext(", start);
    const addEntry = runInNewContext(
        `${source.slice(start, end)}\naddActivityEntry`,
        {}
    );
    const activityLog = Array.from({ length: 20 }, (_, index) => ({
        at: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
        message: `log ${index}`
    }));

    const nextLog = addEntry({ activityLog }, "new entry");
    assert.equal(nextLog.length, 21);
    assert.equal(nextLog[0].message, "log 0");
    assert.equal(nextLog[20].message, "new entry");
});
