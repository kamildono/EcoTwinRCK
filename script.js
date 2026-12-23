/* ===================== Константы ===================== */
const CELL_M = 2, SPEED_M_S = 1;
const CELL_W = 170, CELL_H = 140, PAD = 24;
const STORAGE_KEY = "dt_state_v4";

const DEFAULT_BLOCKS = [
    { name: "ОП1+ОП3", baseTime: 101, operators: 1, speedup: 1, downtime: 0, scrap: 0, pos: { row: 0, col: 0 } },
    { name: "ОП2+ОП5", baseTime: 100, operators: 1, speedup: 1, downtime: 0, scrap: 0, pos: { row: 0, col: 1 } },
    { name: "ОП4+ОП6", baseTime: 100, operators: 1, speedup: 1, downtime: 0, scrap: 0, pos: { row: 0, col: 2 } },
    { name: "ОП7", baseTime: 100, operators: 1, speedup: 1, downtime: 0, scrap: 0, pos: { row: 0, col: 3 } },
    { name: "ОП8 (шуруповёрт)", baseTime: 100, operators: 1, speedup: 1, downtime: 0, scrap: 0, pos: { row: 1, col: 3 } },
    { name: "ОП9+ОП10 (ОТК)", baseTime: 102, operators: 1, speedup: 1, downtime: 0, scrap: 0, pos: { row: 1, col: 2 } }
];
const DEFAULTS = {
    shiftSec: 2400, planUnits: 16, batchSize: 1, transferDelay: 0, fotMode: "piecework",
    underloadThreshold: 60,
    priceRub: 84500, matRub: 22000, packRub: 1500, powerCost: 800, scrapUtil: 6000,
    areaOverride: 0, areaPerPost: 8, areaRate: 2200,
    tableRate: 7000, baseTools: 10000, pneumoCost: 1800, testStandCost: 3500,
    logistCount: 0, perLogist: 7500, otkCount: 0, perOtk: 9000,
    baseSalary: 4500, pieceBonusPct: 10, socialTaxPct: 30,
    overhead: 180000, pneumoFlag: true, testStandFlag: true
};
const TARIFF_IDS = Object.keys(DEFAULTS);

const STATUS_COLORS = {
    bottleneck: { border: '#dc2626', bg: '#fef2f2', time: '#dc2626', marker: 'arr1', bar: '#dc2626' },
    structural: { border: '#d97706', bg: '#fffbeb', time: '#d97706', marker: 'arr2', bar: '#d97706' },
    ok:         { border: '#cbd5e1', bg: '#ffffff', time: '#0284c7', marker: 'arr0', bar: '#0284c7' }
};
const STATUS_BADGE = {
    bottleneck: { cls: 'b-bottle', label: 'УЗКОЕ МЕСТО' },
    structural: { cls: 'b-struct', label: 'НЕДОГРУЗ' },
    ok:         { cls: 'b-ok',     label: 'ОК' }
};

/* ===================== Состояние ===================== */
let pages = [];
let currentPageIdx = 0;
let blocks = [];
let loadedScenarios = [];
let __skipNextSave = false;

/* ===================== Миграция / нормализация ===================== */
function migrateBlock(b) {
    if (!b) return { name: '—', baseTime: 100, operators: 1, speedup: 1, downtime: 0, scrap: 0, pos: { row: 0, col: 0 } };
    const has = b.baseTime !== undefined;
    return {
        name: String(b.name || '—'),
        baseTime: Math.max(0, Number(has ? b.baseTime : b.time) || 0),
        operators: Math.max(1, Number(b.operators) || 1),
        speedup: Math.max(0.01, Number(b.speedup) || 1),
        downtime: Math.max(0, Number(b.downtime) || 0),
        scrap: Math.max(0, Math.min(99, Number(b.scrap) || 0)),
        pos: b.pos && Number.isFinite(b.pos.row) && Number.isFinite(b.pos.col)
            ? { row: b.pos.row, col: b.pos.col } : { row: 0, col: 0 }
    };
}
function migratePage(p) {
    const tariffs = { ...DEFAULTS };
    if (p.tariffs && typeof p.tariffs === "object") {
        Object.keys(DEFAULTS).forEach(k => {
            if (p.tariffs[k] !== undefined) tariffs[k] = p.tariffs[k];
        });
    }
    return {
        title: p.title || "Процесс",
        processName: p.processName || "",
        productName: p.productName || "",
        blocks: (p.blocks || DEFAULT_BLOCKS).map(migrateBlock),
        tariffs,
        // Старое состояние перефильтровываем
        scenarios: filterScenarios(p.scenarios || []),
        scenarioIdx: p.scenarioIdx || 0,
        importedSnapshot: p.importedSnapshot ? {
            ...p.importedSnapshot,
            blocks: (p.importedSnapshot.blocks || []).map(migrateBlock),
            tariffs: (() => {
                const t = { ...DEFAULTS };
                Object.keys(DEFAULTS).forEach(k => {
                    if (p.importedSnapshot.tariffs && p.importedSnapshot.tariffs[k] !== undefined) {
                        t[k] = p.importedSnapshot.tariffs[k];
                    }
                });
                return t;
            })(),
            scenarios: filterScenarios(p.importedSnapshot.scenarios || [])
        } : null,
        graph: p.graph || null
    };
}
function makeNewPage(title, seedBlocks = DEFAULT_BLOCKS) {
    return {
        title: title || "Новый процесс",
        processName: "", productName: "",
        blocks: seedBlocks.map(migrateBlock),
        tariffs: { ...DEFAULTS },
        scenarios: [], scenarioIdx: 0,
        graph: null,
        importedSnapshot: null
    };
}

/* ===================== Persist ===================== */
let saveTimeout = null;
function saveState() {
    if (__skipNextSave) return;
    clearTimeout(saveTimeout);
    saveTimeout = setTimeout(() => {
        try {
            snapshotCurrentPage();
            const data = {
                version: 4,
                pages: pages.map(p => ({
                    title: p.title, processName: p.processName, productName: p.productName,
                    blocks: p.blocks, tariffs: p.tariffs,
                    scenarios: p.scenarios, scenarioIdx: p.scenarioIdx,
                    graph: p.graph || null,
                    importedSnapshot: p.importedSnapshot
                })),
                currentPageIdx
            };
            localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
            const el = document.getElementById("saveIndicator");
            if (el) {
                const n = new Date();
                el.textContent = `💾 ${String(n.getHours()).padStart(2,'0')}:${String(n.getMinutes()).padStart(2,'0')}`;
            }
        } catch (e) {
            console.warn('Save failed:', e);
        }
    }, 400);
}
function loadState() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return false;
        const data = JSON.parse(raw);
        if (!data || !data.pages || !data.pages.length) return false;
        pages = data.pages.map(migratePage);
        currentPageIdx = Math.max(0, Math.min(data.currentPageIdx || 0, pages.length - 1));
        return true;
    } catch (e) {
        console.warn('Load failed:', e);
        return false;
    }
}

/* ===================== Snapshot / apply ===================== */
function captureTariffs() {
    const t = {};
    TARIFF_IDS.forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        t[id] = el.type === "checkbox" ? el.checked : el.value;
    });
    return t;
}
function snapshotCurrentPage() {
    if (!pages[currentPageIdx]) return;
    const p = pages[currentPageIdx];
    p.blocks = blocks.map(b => ({ ...b, pos: { ...b.pos } }));
    p.tariffs = captureTariffs();
    p.scenarios = loadedScenarios;
    p.scenarioIdx = Number(document.getElementById("scenarioSelect").value) || 0;
}
function applyPageToDom(idx) {
    currentPageIdx = idx;
    const p = pages[idx];
    blocks = p.blocks.map(b => ({ ...b, pos: { ...b.pos } }));
    TARIFF_IDS.forEach(id => {
        const el = document.getElementById(id);
        if (!el || p.tariffs[id] === undefined) return;
        if (el.type === "checkbox") el.checked = !!p.tariffs[id];
        else el.value = p.tariffs[id];
    });
    loadedScenarios = p.scenarios || [];
    const sel = document.getElementById("scenarioSelect");
    const bar = document.getElementById("scenarioBar");
    if (loadedScenarios.length) {
        sel.innerHTML = loadedScenarios.map((s, i) =>
            `<option value="${i}">${escapeHtml(s.scenario_name || s.scenario_id || "S" + (i + 1))}</option>`
        ).join("");
        sel.value = p.scenarioIdx || 0;
        bar.style.display = "flex";
        updateScenarioInfo();
    } else {
        bar.style.display = "none";
    }
    updateResetBtnLabel();
    renderTabs();
    renderPageContext();
    setSummary([]);
    setStatus(`Активна страница «${p.title}».`, "ok");
    render();
}
function switchPage(idx) {
    if (idx === currentPageIdx || !pages[idx]) return;
    snapshotCurrentPage();
    applyPageToDom(idx);
}
function addPage() {
    snapshotCurrentPage();
    const newIdx = pages.length;
    pages.push(makeNewPage(`Процесс ${newIdx + 1}`));
    applyPageToDom(newIdx);
    setStatus("Создана новая страница. Загрузите таблицу или введите данные.", "ok");
}
function deletePage(idx) {
    if (pages.length <= 1) return;
    const removed = pages[idx];
    if (!confirm(`Удалить страницу «${removed.title}»?`)) return;
    pages.splice(idx, 1);
    if (currentPageIdx >= pages.length) currentPageIdx = pages.length - 1;
    else if (currentPageIdx > idx) currentPageIdx--;
    applyPageToDom(currentPageIdx);
    setStatus(`Страница «${removed.title}» удалена.`, "ok");
}
function updateResetBtnLabel() {
    const btn = document.getElementById("resetBtn");
    if (!btn) return;
    const p = pages[currentPageIdx];
    if (p && p.importedSnapshot) {
        btn.textContent = "↺ Сброс к загруженному";
        btn.title = "Восстановит состояние сразу после загрузки файла";
    } else {
        btn.textContent = "↺ Сброс к исходным";
        btn.title = "Восстановит исходные значения по умолчанию";
    }
}

/* ===================== Утилиты ===================== */
function escapeHtml(s) {
    return String(s ?? "").replace(/[&<>"']/g,
        c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function setStatus(msg, type = "") {
    const el = document.getElementById("importStatus");
    el.textContent = msg;
    el.style.color = type === "ok" ? "var(--good)" : type === "err" ? "var(--bad)" : "var(--muted)";
}
function setSummary(chips) {
    const el = document.getElementById("importSummary");
    if (!chips.length) { el.style.display = "none"; el.innerHTML = ""; return; }
    el.style.display = "block";
    el.innerHTML = "Импорт: " + chips.join(" · ");
}
function renderPageContext() {
    const el = document.getElementById("pageContext");
    const p = pages[currentPageIdx];
    if (!p) return;
    const parts = [];
    if (p.processName) parts.push(`<b>${escapeHtml(p.processName)}</b>`);
    if (p.productName) parts.push(`изделие: ${escapeHtml(p.productName)}`);
    parts.push(`страница ${currentPageIdx + 1} из ${pages.length}`);
    if (p.importedSnapshot) parts.push('📁 загружен файл');
    el.innerHTML = parts.join(" · ");
}
function parseNumberClean(val, fallback = 0) {
    if (typeof val === "number") return Number.isFinite(val) ? val : fallback;
    if (val === null || val === undefined) return fallback;
    const cleaned = String(val).replace(",", ".").replace(/[^0-9.\-]/g, "").trim();
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : fallback;
}
function numOrNull(v) {
    if (v === null || v === undefined || v === "") return null;
    if (typeof v === "number") return Number.isFinite(v) ? v : null;
    const n = parseFloat(String(v).replace(",", "."));
    return Number.isFinite(n) ? n : null;
}
function findValueByKeys(row, keys) {
    const entries = Object.entries(row);
    for (const k of keys) {
        const t = k.toLowerCase().trim();
        for (const [c, v] of entries)
            if (String(c).toLowerCase().trim() === t && v !== "" && v != null) return v;
    }
    for (const k of keys) {
        const t = k.toLowerCase().trim();
        if (!t) continue;
        for (const [c, v] of entries)
            if (String(c).toLowerCase().trim().includes(t) && v !== "" && v != null) return v;
    }
    return undefined;
}

/* ===================== Мат-функции ===================== */
function getBlockTC(b) {
    const base = Math.max(0, Number(b.baseTime) || 0);
    const ops = Math.max(1, Number(b.operators) || 1);
    const spd = Math.max(0.01, Number(b.speedup) || 1);
    const dT = Math.max(0, Number(b.downtime) || 0);
    const productiveCycle = base / (spd * ops);
    return { base, ops, spd, dT, productiveCycle, tc: productiveCycle + dT };
}
function computeBlockStatus(tc, taktSec, underloadThresh) {
    const kLoad = taktSec > 0 ? (tc / taktSec) * 100 : 0;
    if (kLoad > 100) return { code: 'bottleneck' };
    if (kLoad < underloadThresh) return { code: 'structural' };
    return { code: 'ok' };
}

/* ============================================================
   НОРМАЛИЗАЦИЯ СЦЕНАРИЕВ: РОВНО 3 (as_is / ideal / to_be)
   ============================================================ */
// Возвращает "as_is" | "ideal" | "to_be" | null.
// Строгость: если scenario_type задан, но не совпал — сценарий отвергается,
// НЕ пытаемся выцепить тип из ID/имени (иначе левые "P01-04" просачиваются).
function normalizeScenarioType(s) {
    if (!s) return null;

    const typeRaw = String(s.scenario_type || "").trim();
    const typeNorm = typeRaw.toLowerCase().replace(/[\s\-]+/g, "_");

    if (typeNorm === "as_is" || typeNorm === "asis") return "as_is";
    if (typeNorm === "ideal") return "ideal";
    if (typeNorm === "to_be" || typeNorm === "tobe") return "to_be";

    // Если поле scenario_type задано, но не распознано — отвергаем.
    // (это отсекает "P01-04", "current", "baseline" и т.п.)
    if (typeRaw) return null;

    // scenario_type пустой → пытаемся вывести тип из ID/имени.
    // Но сначала отсекаем коды постов вида "P01-04", "P1", "P02_P03" и т.п.
    const idStr = String(s.scenario_id || "").trim();
    if (/^p\d+/i.test(idStr)) return null;

    const full = (idStr + " " + String(s.scenario_name || "")).toLowerCase();

    // Отсекаем явные диапазоны постов и прочий мусор
    if (/\bp\d+\s*[-–]\s*\d+/i.test(full)) return null;

    // Строгие паттерны (слово как отдельный токен или классический префикс)
    if (/(^|\s|_)as[_\-\s]?is(\s|_|$)/i.test(full) || /\bs1[_\-\s]/i.test(full)) return "as_is";
    if (/(^|\s|_)ideal(\s|_|$)/i.test(full)        || /\bs2[_\-\s]/i.test(full)) return "ideal";
    if (/(^|\s|_)to[_\-\s]?be(\s|_|$)/i.test(full) || /\bs3[_\-\s]/i.test(full)) return "to_be";

    return null;
}

// Возвращает РОВНО до 3 сценариев: по одному на тип (первый встреченный).
// Порядок фиксированный: As-Is → Ideal → To-Be.
function filterScenarios(raw) {
    const byType = { as_is: null, ideal: null, to_be: null };
    for (const s of (raw || [])) {
        const type = normalizeScenarioType(s);
        if (!type) continue;
        if (!byType[type]) byType[type] = s; // первый побеждает
    }
    return [byType.as_is, byType.ideal, byType.to_be].filter(Boolean);
}

/* ===================== Импорт: определение листов ===================== */
const ALL_HEADER_KEYS = [
    "process_code", "process_name", "shift_duration_sec", "target_output_units",
    "resource_code", "resource_name", "cost_per_shift_k_rub", "category",
    "scenario_id", "scenario_name", "scenario_type", "batch_size",
    "station_id", "loss_type", "impact_output_units", "workstation_id",
    "from_station", "to_station", "from_node", "to_node",
    "block", "блок", "time_sec", "base_time_sec", "duration_sec", "std_duration_sec", "время", "цикл"
];
function findHeaderRow(rawRows) {
    for (let i = 0; i < Math.min(25, rawRows.length); i++) {
        const row = rawRows[i];
        if (!row || !row.length) continue;
        const cells = row.map(c => String(c).trim().toLowerCase());
        let match = 0;
        for (const k of ALL_HEADER_KEYS)
            if (cells.some(c => c === k || c.includes(k))) match++;
        if (match >= 2) return i;
    }
    return -1;
}
function detectBySheetName(name) {
    const n = String(name).toLowerCase();
    if (/process(es)?$|паспорт/.test(n)) return "process";
    if (/resource|тариф|справочник/.test(n)) return "resources";
    if (/scenario|сценари/.test(n)) return "scenarios";
    if (/loss|потер/.test(n)) return "losses";
    if (/edge|связ|граф|transition/.test(n)) return "edges";
    if (/workstation|станц|посты/.test(n) && !/block/.test(n)) return "workstations";
    if (/block|блок|operation|операц/.test(n)) return "workstations";
    return null;
}
function detectSheetType(headers) {
    const h = headers.map(x => String(x).toLowerCase().trim());
    const has = (...keys) => keys.every(k => h.some(x => x === k || x.includes(k)));
    const hasOne = (...keys) => keys.some(k => h.some(x => x === k || x.includes(k)));
    if (has("process_code") || has("shift_duration_sec", "target_output_units")) return "process";
    if (has("resource_code", "category")) return "resources";
    if (has("scenario_id", "batch_size")) return "scenarios";
    if (has("station_id", "loss_type")) return "losses";
    if (hasOne("from_station", "from_node") && hasOne("to_station", "to_node")) return "edges";
    if (hasOne("operators_count", "instrument_speedup", "downtime_sec", "base_time_sec")) return "workstations";
    if (hasOne("station_id", "post_id_to_be", "workstation_id") &&
        hasOne("time_sec", "duration_sec", "std_duration_sec", "время", "цикл")) return "workstations";
    if (hasOne("block", "блок", "op_id", "пост") &&
        hasOne("time_sec", "duration_sec", "std_duration_sec", "время", "цикл")) return "workstations";
    return "unknown";
}

/* ===================== Применение листов ===================== */
function setVal(id, val) {
    const el = document.getElementById(id);
    if (el && val !== null && val !== undefined && !Number.isNaN(val)) el.value = val;
}
function applyProcess(row) {
    if (!row) return false;
    const p = pages[currentPageIdx];
    const shift = numOrNull(row.shift_duration_sec);
    const plan = numOrNull(row.target_output_units);
    const priceK = numOrNull(row.unit_price_k_rub);
    const matK = numOrNull(row.material_cost_k_rub);
    if (shift !== null) setVal("shiftSec", shift);
    if (plan !== null) setVal("planUnits", plan);
    if (priceK !== null) setVal("priceRub", priceK * 1000);
    if (matK !== null) setVal("matRub", matK * 1000);
    const pname = String(row.process_name || "").trim();
    const prodname = String(row.product_name || "").trim();
    if (pname) { p.processName = pname; p.title = pname.slice(0, 30); }
    if (prodname) p.productName = prodname;
    return true;
}
function applyResources(rows) {
    if (!rows || !rows.length) return 0;
    const map = {};
    rows.forEach(r => {
        const code = String(r.resource_code || "").trim().toUpperCase();
        if (code) map[code] = r;
    });
    const rub = (r) => {
        if (!r) return null;
        const v = numOrNull(r.cost_per_shift_k_rub);
        if (v === null) return null;
        const code = String(r.resource_code || "").toUpperCase();
        const unit = String(r.unit || "");
        const isPct = code.includes("_PCT") || unit.includes("доля") || unit.includes("%");
        return isPct ? v : v * 1000;
    };
    const mappings = [
        ["AREA_RENT", "areaRate"], ["WORKBENCH", "tableRate"],
        ["BASE_TOOLS", "baseTools"], ["PNEUMO_CRIMPER", "pneumoCost"],
        ["AUTO_TEST_STAND", "testStandCost"], ["OP_LOGIST", "perLogist"],
        ["OP_QC", "perOtk"], ["OVERHEAD_FIXED", "overhead"],
        ["PACKAGING", "packRub"], ["SCRAP_DISPOSAL", "scrapUtil"],
        ["POWER_PER_UNIT", "powerCost"], ["OP_BASE_SALARY", "baseSalary"],
        ["OP_PIECE_BONUS_PCT", "pieceBonusPct"], ["SOCIAL_TAX_PCT", "socialTaxPct"]
    ];
    let count = 0;
    for (const [code, fieldId] of mappings) {
        const v = rub(map[code]);
        if (v !== null) { setVal(fieldId, v); count++; }
    }
    return count;
}
function applyScenario(obj) {
    if (!obj) return null;
    const setNum = (id, v) => { const n = numOrNull(v); if (n !== null) setVal(id, n); };
    setNum("batchSize", obj.batch_size);
    setNum("transferDelay", obj.transfer_delay_sec);
    setNum("logistCount", obj.logist_cnt);
    setNum("otkCount", obj.otk_cnt);
    const overhead = numOrNull(obj.overhead_k_rub);
    if (overhead !== null) setVal("overhead", overhead * 1000);
    const area = numOrNull(obj.active_area_m2);
    if (area !== null && area > 0) setVal("areaOverride", area);
    // Определяем To-Be/Ideal по нормализованному типу
    const type = normalizeScenarioType(obj);
    const isToBe = type === "to_be" || type === "ideal";
    const pn = document.getElementById("pneumoFlag");
    const ts = document.getElementById("testStandFlag");
    if (pn) pn.checked = isToBe;
    if (ts) ts.checked = isToBe;
    return obj.scenario_name || obj.scenario_id || "—";
}
function applyScenarioByIndex(idx) {
    const i = Number(idx);
    if (!loadedScenarios[i]) return;
    applyScenario(loadedScenarios[i]);
    setStatus(`Применён сценарий: ${loadedScenarios[i].scenario_name || loadedScenarios[i].scenario_id}`, "ok");
    render();
    updateScenarioInfo();
}
function updateScenarioInfo() {
    const el = document.getElementById("scenarioInfo");
    if (!el || !loadedScenarios.length) return;
    const i = Number(document.getElementById("scenarioSelect").value);
    const s = loadedScenarios[i];
    if (!s) return;
    const t = normalizeScenarioType(s) || "?";
    const typeLabel = { as_is: "As-Is", ideal: "Ideal", to_be: "To-Be" }[t] || "?";
    el.textContent = `${s.scenario_id || ""} · ${typeLabel} · ${s.status || ""}`;
}

/* ===================== Извлечение workstations ===================== */
function extractWorkstations(rows) {
    const grouped = new Map();
    for (const r of rows) {
        if (!r) continue;
        const name = String(findValueByKeys(r, [
            "station_id", "station_name", "workstation_id", "post_id_to_be",
            "block", "блок", "операция", "operation", "op_id", "code", "name", "наименование", "описание"
        ]) ?? "").trim();
        if (!name || /^(итого|total|summary|всего)/i.test(name)) continue;
        const baseTime = parseNumberClean(findValueByKeys(r, [
            "base_time_sec", "time_sec", "std_duration_sec", "duration_sec", "время", "цикл", "сек"
        ]), 0);
        const operators = Math.max(1, parseNumberClean(findValueByKeys(r,
            ["operators_count", "operators", "операторов", "n_опер"]), 1));
        const speedup = Math.max(0.01, parseNumberClean(findValueByKeys(r,
            ["instrument_speedup", "speedup", "k_инстр", "ускорение"]), 1));
        const downtime = Math.max(0, parseNumberClean(findValueByKeys(r,
            ["downtime_sec", "downtime", "простой", "t_прост"]), 0));
        const scrapRaw = findValueByKeys(r, ["defect_prob", "scrap_pct", "брак", "defect"]);
        let scrapPct = parseNumberClean(scrapRaw, 0);
        if (scrapPct > 0 && scrapPct <= 1) scrapPct *= 100;
        if (baseTime <= 0 && downtime <= 0) continue;
        if (!grouped.has(name)) {
            grouped.set(name, { name, baseTime, operators, speedup, downtime, scrap: scrapPct });
        } else {
            const cur = grouped.get(name);
            cur.baseTime = Number((cur.baseTime + baseTime).toFixed(1));
            cur.downtime = Number((cur.downtime + downtime).toFixed(1));
            cur.operators = Math.max(cur.operators, operators);
            cur.speedup = Math.min(cur.speedup, speedup);
            cur.scrap = Number(Math.max(cur.scrap, scrapPct).toFixed(2));
        }
    }
    return Array.from(grouped.values());
}
function orderByEdges(blocksList, edges) {
    if (!edges || !edges.length) return blocksList;
    const parents = {}, children = {}, nodes = new Set();
    for (const e of edges) {
        const from = String(e.from_station || e.from_node || e.from || "").trim();
        const to = String(e.to_station || e.to_node || e.to || "").trim();
        if (!from || !to) continue;
        nodes.add(from); nodes.add(to);
        (parents[to] = parents[to] || []).push(from);
        (children[from] = children[from] || []).push(to);
    }
    if (!nodes.size) return blocksList;
    let start = null;
    for (const n of nodes) if (!parents[n] || parents[n].length === 0) { start = n; break; }
    if (!start) return blocksList;
    const ordered = [], seen = new Set();
    let cur = start;
    while (cur && !seen.has(cur)) {
        seen.add(cur); ordered.push(cur);
        const ch = children[cur] || [];
        cur = ch[0] || null;
    }
    const map = new Map(blocksList.map(b => [b.name, b]));
    const result = [];
    for (const name of ordered) {
        if (map.has(name)) result.push(map.get(name));
        else result.push({ name, baseTime: 100, operators: 1, speedup: 1, downtime: 0, scrap: 0 });
    }
    for (const b of blocksList) if (!seen.has(b.name)) result.push(b);
    return result;
}
function assignPositions(list) {
    const cols = Math.min(4, Math.max(1, list.length));
    list.forEach((b, i) => {
        const row = Math.floor(i / cols);
        let col = i % cols;
        if (row % 2 === 1) col = cols - 1 - col;
        b.pos = { row, col };
    });
    return list;
}

/* ===================== Импорт книги ===================== */
async function importWorkbook(wb) {
    const chips = [];
    let process = null, resources = null, scenariosRaw = [], workstations = null, edges = null;
    const graphData = {
        processes: [], workstations: [], operations: [], edges: [],
        layout: [], routes: [], scenarios: [], losses: [], bom: [], resources: []
    };

    for (const sheetName of wb.SheetNames) {
        const ws = wb.Sheets[sheetName];
        const rawRows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });
        if (!rawRows.length) {
            chips.push(`<span class="chip warn">${escapeHtml(sheetName)}: пусто</span>`);
            continue;
        }

        // НОВОЕ: собираем все секции листа для графа
        const sections = parseSheetSections(rawRows);
        for (const sec of sections) {
            const t = classifySection(sec.headers);
            if (t !== "unknown") graphData[t].push(...sec.rows);
        }

        const hIdx = findHeaderRow(rawRows);
        if (hIdx < 0) {
            chips.push(`<span class="chip warn">${escapeHtml(sheetName)}: не найдена шапка</span>`);
            continue;
        }
        const headers = rawRows[hIdx].map(h => String(h).trim());
        const data = rawRows.slice(hIdx + 1)
            .map(r => { const o = {}; headers.forEach((h, i) => { if (h) o[h] = r[i] ?? ""; }); return o; })
            .filter(r => Object.values(r).some(v => v !== "" && v != null));
        let type = detectSheetType(headers);
        const nameHint = detectBySheetName(sheetName);
        if ((type === "unknown" || type === "workstations") && nameHint) type = nameHint;
        switch (type) {
            case "process": process = data[0]; chips.push(`<span class="chip">${escapeHtml(sheetName)}→process</span>`); break;
            case "resources": resources = data; chips.push(`<span class="chip">${escapeHtml(sheetName)}→resources(${data.length})</span>`); break;
            case "scenarios": scenariosRaw = data; chips.push(`<span class="chip">${escapeHtml(sheetName)}→scenarios(${data.length})</span>`); break;
            case "losses": chips.push(`<span class="chip warn">${escapeHtml(sheetName)}→losses(${data.length})</span>`); break;
            case "edges": edges = data; chips.push(`<span class="chip">${escapeHtml(sheetName)}→edges(${data.length})</span>`); break;
            case "workstations": workstations = data; chips.push(`<span class="chip">${escapeHtml(sheetName)}→workstations(${data.length})</span>`); break;
            default: chips.push(`<span class="chip warn">${escapeHtml(sheetName)}→unknown</span>`);
        }
    }

    let applied = 0;
    if (process && applyProcess(process)) applied++;
    if (resources && applyResources(resources)) applied++;

    // ===== СЦЕНАРИИ: ровно 3 (As-Is / Ideal / To-Be) =====
    if (scenariosRaw.length) {
        const totalRaw = scenariosRaw.length;
        const filtered = filterScenarios(scenariosRaw); // максимум 3, по одному на тип
        if (filtered.length) {
            loadedScenarios = filtered;
            const sel = document.getElementById("scenarioSelect");
            sel.innerHTML = filtered.map((s, i) => {
                const t = normalizeScenarioType(s);
                const label = { as_is: "As-Is", ideal: "Ideal", to_be: "To-Be" }[t] || "?";
                return `<option value="${i}">${label} — ${escapeHtml(s.scenario_name || s.scenario_id || "S" + (i + 1))}</option>`;
            }).join("");
            // Приоритет при открытии: approved → to_be → ideal → as_is → первый
            let bestIdx = filtered.findIndex(s => String(s.status || "").toLowerCase() === "approved");
            if (bestIdx < 0) bestIdx = filtered.findIndex(s => normalizeScenarioType(s) === "to_be");
            if (bestIdx < 0) bestIdx = 0;
            sel.value = bestIdx;
            applyScenario(filtered[bestIdx]);
            updateScenarioInfo();
            document.getElementById("scenarioBar").style.display = "flex";
            pages[currentPageIdx].scenarios = filtered;
            pages[currentPageIdx].scenarioIdx = bestIdx;
            applied++;

            const dropped = totalRaw - filtered.length;
            const labels = filtered.map(s => {
                const t = normalizeScenarioType(s);
                return { as_is: "As-Is", ideal: "Ideal", to_be: "To-Be" }[t] || "?";
            }).join(", ");
            chips.push(`<span class="chip">сценарии: [${labels}]${dropped ? ` · отсеяно ${dropped}` : ""}</span>`);
        } else {
            chips.push(`<span class="chip warn">scenarios: 0 валидных (As-Is/Ideal/To-Be не найдены, отсеяно ${totalRaw})</span>`);
        }
    }

    if (workstations) {
        let parsed = extractWorkstations(workstations);
        if (parsed.length) {
            if (edges) parsed = orderByEdges(parsed, edges);
            blocks = assignPositions(parsed);
            applied++;
        }
    }

    // НОВОЕ: строим графы по всем сценариям
    if (graphData.scenarios.length && (graphData.edges.length || graphData.operations.length)) {
        const graph = buildAllScenarioGraphs(graphData);
        if (graph) {
            pages[currentPageIdx].graph = graph;
            const totalNodes = graph.scenarios.reduce((a, s) => a + s.nodes.length, 0);
            const totalEdges = graph.scenarios.reduce((a, s) => a + s.edges.length, 0);
            chips.push(`<span class="chip">граф: ${graph.scenarios.length} сцен. · ${totalNodes} узлов · ${totalEdges} рёбер</span>`);
            applied++;
        }
    }

    setSummary(chips);
    setStatus(applied > 0 ? `Импортировано сущностей: ${applied}` : "Нечего применять",
        applied > 0 ? "ok" : "err");
    renderTabs(); renderPageContext(); render();

    if (applied > 0) {
        snapshotCurrentPage();
        const p = pages[currentPageIdx];
        p.importedSnapshot = {
            blocks: JSON.parse(JSON.stringify(p.blocks)),
            tariffs: { ...p.tariffs },
            scenarios: JSON.parse(JSON.stringify(p.scenarios || [])),
            scenarioIdx: p.scenarioIdx || 0,
            processName: p.processName,
            productName: p.productName,
            title: p.title,
            graph: p.graph ? JSON.parse(JSON.stringify(p.graph)) : null
        };
        updateResetBtnLabel();
        renderPageContext();
        saveState();
    }
}

/* ===================== Обработчики файлов ===================== */
function parseCsvText(text) {
    text = text.replace(/^\uFEFF/, "");
    const lines = text.split(/\r?\n/).filter(l => l.trim().length > 0);
    if (lines.length < 2) throw new Error("Файл пуст.");
    const sep = (lines[0].split(";").length > lines[0].split(",").length) ? ";" : ",";
    function parseLine(line) {
        const res = []; let cur = ""; let inQ = false;
        for (let i = 0; i < line.length; i++) {
            const ch = line[i];
            if (inQ) {
                if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
                else if (ch === '"') inQ = false;
                else cur += ch;
            } else {
                if (ch === '"') inQ = true;
                else if (ch === sep) { res.push(cur); cur = ""; }
                else cur += ch;
            }
        }
        res.push(cur); return res;
    }
    const headers = parseLine(lines[0]).map(h => h.trim());
    return lines.slice(1).map(line => {
        const cols = parseLine(line);
        const obj = {}; headers.forEach((h, idx) => { obj[h] = cols[idx] ?? ""; });
        return obj;
    });
}

async function handleTableFileUpload(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
        setStatus(`Читаем файл ${file.name}…`);
        if (/\.csv$/i.test(file.name)) {
            const rows = parseCsvText(await file.text());
            const parsed = extractWorkstations(rows);
            if (!parsed.length) throw new Error("Не удалось распознать блоки в CSV.");
            blocks = assignPositions(parsed);
            setSummary([`<span class="chip">CSV→blocks(${parsed.length})</span>`]);
            setStatus(`Загружено блоков: ${parsed.length}.`, "ok");
            render();
            snapshotCurrentPage();
            const p = pages[currentPageIdx];
            p.importedSnapshot = {
                blocks: JSON.parse(JSON.stringify(p.blocks)),
                tariffs: { ...p.tariffs },
                scenarios: JSON.parse(JSON.stringify(p.scenarios || [])),
                scenarioIdx: p.scenarioIdx || 0,
                processName: p.processName, productName: p.productName, title: p.title
            };
            updateResetBtnLabel();
            saveState();
        } else {
            if (typeof XLSX === "undefined") throw new Error("XLSX-библиотека не загружена.");
            const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
            await importWorkbook(wb);
        }
    } catch (err) {
        setStatus(err?.message || "Ошибка чтения файла.", "err");
        setSummary([]);
    } finally { event.target.value = ""; }
}

function downloadSampleCsv() {
    const csv = [
        "Блок;Время (сек);Брак (%)",
        "ОП1+ОП3;101;0", "ОП2+ОП5;100;0", "ОП4+ОП6;100;0",
        "ОП7;100;0", "ОП8 (шуруповёрт);100;0", "ОП9+ОП10 (ОТК);102;0"
    ].join("\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "sample_blocks_input.csv"; a.click();
    URL.revokeObjectURL(url);
}

/* ===================== Пресеты / сброс ===================== */
function loadPresetToBe() {
    blocks = DEFAULT_BLOCKS.map(migrateBlock);
    render();
}
function loadPresetAsIs() {
    const data = [
        { name: "ОП1", baseTime: 89, scrap: 5 }, { name: "ОП2", baseTime: 66, scrap: 0 },
        { name: "ОП3", baseTime: 13, scrap: 0 }, { name: "ОП4", baseTime: 61, scrap: 0 },
        { name: "ОП5", baseTime: 35, scrap: 0 }, { name: "ОП6", baseTime: 39, scrap: 0 },
        { name: "ОП7", baseTime: 101, scrap: 5 }, { name: "ОП8 (ручной)", baseTime: 171, scrap: 12 },
        { name: "ОП9", baseTime: 82, scrap: 0 }, { name: "ОП10 (ОТК)", baseTime: 22, scrap: 0 }
    ];
    blocks = assignPositions(data.map(b => migrateBlock(b)));
    render();
}

function resetCurrent() {
    const p = pages[currentPageIdx];
    if (!p) return;
    if (p.importedSnapshot) {
        p.blocks = p.importedSnapshot.blocks.map(migrateBlock);
        p.tariffs = { ...p.importedSnapshot.tariffs };
        p.scenarios = filterScenarios(p.importedSnapshot.scenarios || []); // перефильтровка
        p.scenarioIdx = p.importedSnapshot.scenarioIdx || 0;
        p.processName = p.importedSnapshot.processName || "";
        p.productName = p.importedSnapshot.productName || "";
        p.title = p.importedSnapshot.title || p.title;
        blocks = p.blocks.map(b => ({ ...b, pos: { ...b.pos } }));
        TARIFF_IDS.forEach(id => {
            const el = document.getElementById(id);
            if (!el || p.tariffs[id] === undefined) return;
            if (el.type === "checkbox") el.checked = !!p.tariffs[id];
            else el.value = p.tariffs[id];
        });
        loadedScenarios = p.scenarios;
        p.graph = p.importedSnapshot.graph ? JSON.parse(JSON.stringify(p.importedSnapshot.graph)) : null;
        const sel = document.getElementById("scenarioSelect");
        const bar = document.getElementById("scenarioBar");
        if (loadedScenarios.length) {
            sel.innerHTML = loadedScenarios.map((s, i) => {
                const t = normalizeScenarioType(s);
                const label = { as_is: "As-Is", ideal: "Ideal", to_be: "To-Be" }[t] || "?";
                return `<option value="${i}">${label} — ${escapeHtml(s.scenario_name || s.scenario_id || "S" + (i + 1))}</option>`;
            }).join("");
            sel.value = Math.min(p.scenarioIdx || 0, loadedScenarios.length - 1);
            bar.style.display = "flex";
            updateScenarioInfo();
        } else {
            bar.style.display = "none";
        }
        setStatus("Восстановлено из загруженного файла.", "ok");
    } else {
        p.blocks = DEFAULT_BLOCKS.map(migrateBlock);
        p.tariffs = { ...DEFAULTS };
        p.scenarios = [];
        p.scenarioIdx = 0;
        p.processName = ""; p.productName = "";
        p.title = `Процесс ${currentPageIdx + 1}`;
        blocks = p.blocks.map(b => ({ ...b, pos: { ...b.pos } }));
        TARIFF_IDS.forEach(id => {
            const el = document.getElementById(id);
            if (!el) return;
            if (el.type === "checkbox") el.checked = !!DEFAULTS[id];
            else el.value = DEFAULTS[id];
        });
        loadedScenarios = [];
        document.getElementById("scenarioBar").style.display = "none";
        p.graph = null;
        setStatus("Сброс текущей страницы к исходным значениям.", "ok");
    }
    setSummary([]);
    renderTabs(); renderPageContext(); render(); saveState();
}

/* ===================== Управление постами ===================== */
function freeCell() {
    if (!blocks.length) return { row: 0, col: 0 };
    const occupied = new Set(blocks.map(b => `${b.pos.row}:${b.pos.col}`));
    const last = blocks[blocks.length - 1];
    let row = last.pos.row, col = last.pos.col + 1;
    while (occupied.has(`${row}:${col}`)) { col++; if (col > 6) { col = 0; row++; } }
    return { row, col };
}
function addBlock() {
    blocks.push({
        name: `ОП${blocks.length + 1}`,
        baseTime: 100, operators: 1, speedup: 1, downtime: 0, scrap: 0,
        pos: freeCell()
    });
    render();
}
function removeBlock(i) { if (blocks.length > 1) { blocks.splice(i, 1); render(); } }
function swapByFlow(i) {
    if (i >= blocks.length - 1) return;
    const a = blocks[i], b = blocks[i + 1];
    const tmp = {
        name: a.name, baseTime: a.baseTime, operators: a.operators,
        speedup: a.speedup, downtime: a.downtime, scrap: a.scrap
    };
    a.name = b.name; a.baseTime = b.baseTime; a.operators = b.operators;
    a.speedup = b.speedup; a.downtime = b.downtime; a.scrap = b.scrap;
    b.name = tmp.name; b.baseTime = tmp.baseTime; b.operators = tmp.operators;
    b.speedup = tmp.speedup; b.downtime = tmp.downtime; b.scrap = tmp.scrap;
    render();
}
function swapGridToggle(i, axis) {
    const b = blocks[i];
    if (!b || !b.pos) return;
    const { row, col } = b.pos;
    let j = -1;
    if (axis === "h") {
        j = blocks.findIndex((x, k) => k !== i && x.pos.row === row && x.pos.col === col + 1);
        if (j < 0) j = blocks.findIndex((x, k) => k !== i && x.pos.row === row && x.pos.col === col - 1);
    } else {
        j = blocks.findIndex((x, k) => k !== i && x.pos.row === row + 1 && x.pos.col === col);
        if (j < 0) j = blocks.findIndex((x, k) => k !== i && x.pos.row === row - 1 && x.pos.col === col);
    }
    if (j < 0) return;
    const tmp = blocks[i].pos; blocks[i].pos = blocks[j].pos; blocks[j].pos = tmp;
    render();
}
function mergeWithNext(i) {
    if (i >= blocks.length - 1) return;
    const a = blocks[i], b = blocks[i + 1];
    const tcA = getBlockTC(a), tcB = getBlockTC(b);
    const dA = Math.max(0, Math.min(99, Number(a.scrap) || 0)) / 100;
    const dB = Math.max(0, Math.min(99, Number(b.scrap) || 0)) / 100;
    blocks[i] = {
        name: `${a.name}+${b.name}`,
        baseTime: Number((tcA.productiveCycle + tcB.productiveCycle).toFixed(1)),
        operators: 1, speedup: 1,
        downtime: Number((tcA.dT + tcB.dT).toFixed(1)),
        scrap: Number(((1 - (1 - dA) * (1 - dB)) * 100).toFixed(2)),
        pos: { ...a.pos }
    };
    blocks.splice(i + 1, 1);
    render();
}

/* ===================== Расчёты ===================== */
function fmtRub(n) {
    return new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(Math.round(n)) + " ₽";
}
function computeMetrics() {
    const g = id => Number(document.getElementById(id).value) || 0;
    const chk = id => document.getElementById(id).checked ? 1 : 0;
    const shiftSec = Math.max(1, g("shiftSec") || 1200);
    const planUnits = Math.max(1, g("planUnits") || 10);
    const taktSec = shiftSec / planUnits;
    const batchSize = Math.max(1, g("batchSize") || 1);
    const transferDelay = g("transferDelay");
    const underloadThreshold = g("underloadThreshold") || 60;
    const priceRub = g("priceRub");
    const matRub = g("matRub") || 22000;
    const packRub = g("packRub") || 1500;
    const powerCost = g("powerCost") || 800;
    const scrapUtil = g("scrapUtil") || 6000;
    const fotMode = document.getElementById("fotMode").value;
    const areaOverride = g("areaOverride");
    const areaPerPost = g("areaPerPost") || 8;
    const areaRate = g("areaRate") || 2200;
    const tableRate = g("tableRate") || 7000;
    const baseTools = g("baseTools") || 10000;
    const pneumoCost = g("pneumoCost") || 1800;
    const testStandCost = g("testStandCost") || 3500;
    const logistCount = g("logistCount");
    const perLogist = g("perLogist") || 7500;
    const otkCount = g("otkCount");
    const perOtk = g("perOtk") || 9000;
    const baseSalary = g("baseSalary") || 4500;
    const pieceBonusPct = (g("pieceBonusPct") || 10) / 100;
    const socialTaxPct = (g("socialTaxPct") || 30) / 100;
    const overhead = g("overhead") || 180000;
    const pneumo = chk("pneumoFlag");
    const testStand = chk("testStandFlag");

    const tcs = blocks.map(getBlockTC);
    const blockData = blocks.map((b, i) => {
        const { tc, productiveCycle, dT, ops } = tcs[i];
        const prevTC = i > 0 ? tcs[i - 1].tc : 0;
        const dt = i > 0 ? tc - prevTC : 0;
        let distM = 0;
        if (i > 0 && blocks[i - 1].pos && b.pos) {
            distM = (Math.abs(b.pos.row - blocks[i - 1].pos.row) +
                Math.abs(b.pos.col - blocks[i - 1].pos.col)) * CELL_M;
        }
        const wait = i > 0
            ? transferDelay + Math.max(0, dt) + (batchSize - 1) * Math.max(0, dt) + distM / SPEED_M_S
            : 0;
        const kLoad = taktSec > 0 ? (tc / taktSec) * 100 : 0;
        return {
            name: b.name, tc, productiveCycle, downtime: dT, operators: ops,
            scrap: Number(b.scrap) || 0, dt, distM, wait, kLoad, S: taktSec - tc
        };
    });

    let vpp = 0;
    blockData.forEach(bd => { vpp += bd.tc + bd.wait; bd.cumulativeVPP = vpp; });
    const tcLine = blockData.length ? Math.max(...blockData.map(b => b.tc)) : 0;
    const lastTC = blockData.length ? blockData[blockData.length - 1].tc : 0;
    const sumLeadMin = vpp / 60;
    const rampUpSec = Math.max(0, vpp - lastTC);

    const rawUnits = tcLine > 0 && shiftSec >= rampUpSec
        ? Math.floor((shiftSec - rampUpSec) / tcLine) + 1 : 0;
    const fty = blockData.reduce((a, b) =>
        a * (1 - Math.min(0.99, Math.max(0, b.scrap / 100))), 1);
    const goodUnits = Math.max(0, rawUnits * fty);
    const scrapUnits = Math.max(0, rawUnits - goodUnits);

    blockData.forEach(bd => {
        bd.wSync = Math.max(0, tcLine - bd.tc);
        bd.usefulTime = goodUnits * bd.productiveCycle;
        bd.wTotal = Math.max(0, shiftSec - bd.usefulTime);
        bd.underloadShare = shiftSec > 0 ? (bd.wTotal / shiftSec) * 100 : 0;
        bd.nodeShiftCost = bd.operators * baseSalary * (1 + socialTaxPct) + tableRate;
        bd.idleCost = shiftSec > 0 ? (bd.wTotal / shiftSec) * bd.nodeShiftCost : 0;
        bd.status = computeBlockStatus(bd.tc, taktSec, underloadThreshold);
    });

    const autoArea = blocks.length * areaPerPost + 40;
    const area = areaOverride > 0 ? areaOverride : autoArea;
    const baseFOT = blocks.length * baseSalary;
    const pieceFOT = fotMode === "piecework"
        ? goodUnits * blocks.length * matRub * pieceBonusPct : 0;
    const socialFOT = (baseFOT + pieceFOT) * socialTaxPct;
    const logistFOT = logistCount * perLogist;
    const otkFOT = otkCount * perOtk;
    const totalFOT = baseFOT + pieceFOT + socialFOT + logistFOT + otkFOT;

    const equipmentFC = area * areaRate + blocks.length * tableRate + baseTools
        + pneumo * pneumoCost + testStand * testStandCost;
    const laborFC = baseFOT + baseFOT * socialTaxPct + logistFOT + otkFOT;
    const FC = equipmentFC + laborFC + overhead;

    const vcPerUnitLabor = fotMode === "piecework"
        ? blocks.length * matRub * pieceBonusPct * (1 + socialTaxPct) : 0;
    const VC_ed = matRub + packRub + powerCost + vcPerUnitLabor;
    const VC = goodUnits * VC_ed + scrapUnits * (matRub + scrapUtil);

    const totalCost = FC + VC;
    const revenue = goodUnits * priceRub;
    const profit = revenue - totalCost;
    const unitCost = goodUnits > 0 ? totalCost / goodUnits : 0;
    const marginUnit = priceRub - VC_ed;
    const BEP = marginUnit > 0 ? Math.ceil(FC / marginUnit) : null;
    const DS = profit + totalFOT;
    const headcount = blocks.length + logistCount + otkCount;
    const PT = headcount > 0 ? DS / headcount : 0;

    const sumTC = blockData.reduce((a, b) => a + b.tc, 0);
    const LBE = (blockData.length > 0 && tcLine > 0)
        ? (sumTC / (blockData.length * tcLine)) * 100 : 0;
    const totalIdleCost = blockData.reduce((a, b) => a + b.idleCost, 0);
    const totalDistM = blockData.reduce((a, b) => a + b.distM, 0);
    const avgBuf = blockData.length
        ? blockData.reduce((a, b) => a + (taktSec - b.tc), 0) / blockData.length : 0;

    return {
        shiftSec, planUnits, taktSec, batchSize, transferDelay, underloadThreshold,
        maxCycle: tcLine, tcLine, sumLeadMin, rampUpSec, totalVPP: vpp, blockData,
        rawUnits, goodUnits, scrapUnits, FC, VC, totalCost, revenue, profit,
        unitCost, BEP, DS, PT, totalFOT, avgBuf, marginUnit,
        tables: blocks.length, area, areaAuto: autoArea, totalDistM,
        baseFOT, pieceFOT, socialFOT,
        LBE, totalIdleCost
    };
}

/* ===================== Графики 1–3 ===================== */
const C = {
    axis: "#cbd5e1", text: "#475569", muted: "#94a3b8",
    bar: "#0284c7", barBottle: "#dc2626", barUnder: "#d97706",
    barAsIs: "#cbd5e1", line: "#16a34a", planLine: "#94a3b8"
};

function renderCharts(m) {
    const w = 440, h = 210, padL = 36, padR = 14, padT = 18, padB = 42;
    const plotW = w - padL - padR, plotH = h - padT - padB;
    const maxVal = Math.max(m.taktSec * 1.2, m.maxCycle * 1.1, 140);
    const barSlot = plotW / Math.max(1, m.blockData.length);
    const barW = Math.min(36, barSlot * 0.62);
    const taktY = padT + plotH - (m.taktSec / maxVal) * plotH;

    const barsSvg = m.blockData.map((bd, i) => {
        const t = bd.tc;
        const bh = (t / maxVal) * plotH;
        const x = padL + i * barSlot + (barSlot - barW) / 2;
        const y = padT + plotH - bh;
        const color = STATUS_COLORS[bd.status.code]?.bar || C.bar;
        const shortName = bd.name.length > 9 ? bd.name.slice(0, 8) + "…" : bd.name;
        return `
        <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="4" fill="${color}" />
        <text x="${(x + barW / 2).toFixed(1)}" y="${(y - 4).toFixed(1)}" fill="${C.text}" font-size="10" font-weight="600" text-anchor="middle">${t.toFixed(0)}с</text>
        <text x="${(x + barW / 2).toFixed(1)}" y="${h - 14}" fill="${C.muted}" font-size="9" text-anchor="middle">${escapeHtml(shortName)}</text>`;
    }).join("");

    document.getElementById("chartYamazumi").innerHTML = `
      <svg viewBox="0 0 ${w} ${h}">
        <line x1="${padL}" y1="${padT + plotH}" x2="${w - padR}" y2="${padT + plotH}" stroke="${C.axis}" />
        <line x1="${padL}" y1="${taktY.toFixed(1)}" x2="${w - padR}" y2="${taktY.toFixed(1)}" stroke="${C.line}" stroke-width="1.5" stroke-dasharray="5,4" />
        <text x="${w - padR}" y="${(taktY - 4).toFixed(1)}" fill="${C.line}" font-size="10" text-anchor="end">Такт ${m.taktSec.toFixed(0)}с</text>
        ${barsSvg}
      </svg>`;

    const asIs = { rev: 140, cost: 521, prof: -381 };
    const cur = { rev: Math.round(m.revenue / 1000), cost: Math.round(m.totalCost / 1000), prof: Math.round(m.profit / 1000) };
    const items = [
        { lbl: "Выручка", a: asIs.rev, b: cur.rev },
        { lbl: "Затраты", a: asIs.cost, b: cur.cost },
        { lbl: "EBIT", a: asIs.prof, b: cur.prof }
    ];
    const maxAbs = Math.max(750, ...items.flatMap(it => [Math.abs(it.a), Math.abs(it.b)]));
    const zeroY = padT + plotH * 0.62;
    const scaleY = (plotH * 0.56) / maxAbs;
    const grpW = plotW / 3;

    const cmpSvg = items.map((it, idx) => {
        const gx = padL + idx * grpW + grpW * 0.2;
        const bw = 24;
        const ha = Math.abs(it.a) * scaleY, hb = Math.abs(it.b) * scaleY;
        const ya = it.a >= 0 ? zeroY - ha : zeroY, yb = it.b >= 0 ? zeroY - hb : zeroY;
        const colB = it.lbl === "EBIT" ? (it.b >= 0 ? C.line : C.barBottle) : C.bar;
        return `
        <rect x="${gx.toFixed(1)}" y="${ya.toFixed(1)}" width="${bw}" height="${Math.max(2, ha).toFixed(1)}" rx="3" fill="${C.barAsIs}" />
        <text x="${(gx + bw / 2).toFixed(1)}" y="${(it.a >= 0 ? ya - 4 : ya + ha + 11).toFixed(1)}" fill="${C.muted}" font-size="9" text-anchor="middle">${it.a}к</text>
        <rect x="${(gx + bw + 8).toFixed(1)}" y="${yb.toFixed(1)}" width="${bw}" height="${Math.max(2, hb).toFixed(1)}" rx="3" fill="${colB}" />
        <text x="${(gx + bw * 1.5 + 8).toFixed(1)}" y="${(it.b >= 0 ? yb - 4 : yb + hb + 11).toFixed(1)}" fill="${C.text}" font-size="10" font-weight="700" text-anchor="middle">${it.b}к</text>
        <text x="${(gx + bw + 4).toFixed(1)}" y="${h - 10}" fill="${C.text}" font-size="10" text-anchor="middle">${it.lbl}</text>`;
    }).join("");

    document.getElementById("chartDoPosle").innerHTML = `
      <svg viewBox="0 0 ${w} ${h}">
        <line x1="${padL}" y1="${zeroY.toFixed(1)}" x2="${w - padR}" y2="${zeroY.toFixed(1)}" stroke="${C.axis}" />
        <rect x="${padL}" y="6" width="10" height="10" fill="${C.barAsIs}" rx="2" /><text x="${padL + 14}" y="14" fill="${C.muted}" font-size="10">До (As-Is)</text>
        <rect x="${padL + 82}" y="6" width="10" height="10" fill="${C.bar}" rx="2" /><text x="${padL + 96}" y="14" fill="${C.text}" font-size="10">Текущий</text>
        ${cmpSvg}
      </svg>`;

    const steps = 6;
    const maxOut = Math.max(m.planUnits, Math.ceil(m.goodUnits), 10);
    const planPts = [], factPts = [];
    let labels = "";
    for (let s = 0; s <= steps; s++) {
        const t = (m.shiftSec / steps) * s;
        const x = padL + (plotW / steps) * s;
        const pVal = (m.planUnits / steps) * s;
        const rawAtT = m.maxCycle > 0 && t >= m.rampUpSec
            ? Math.floor((t - m.rampUpSec) / m.maxCycle) + 1 : 0;
        const fVal = m.rawUnits > 0 ? rawAtT * (m.goodUnits / m.rawUnits) : 0;
        planPts.push(`${x.toFixed(1)},${(padT + plotH - (pVal / maxOut) * plotH).toFixed(1)}`);
        factPts.push(`${x.toFixed(1)},${(padT + plotH - (fVal / maxOut) * plotH).toFixed(1)}`);
        labels += `<text x="${x.toFixed(1)}" y="${h - 12}" fill="${C.muted}" font-size="9" text-anchor="middle">${Math.round(t / 60)}м</text>`;
    }

    document.getElementById("chartThroughput").innerHTML = `
      <svg viewBox="0 0 ${w} ${h}">
        <line x1="${padL}" y1="${padT + plotH}" x2="${w - padR}" y2="${padT + plotH}" stroke="${C.axis}" />
        <polyline fill="none" stroke="${C.planLine}" stroke-width="2" stroke-dasharray="4,4" points="${planPts.join(" ")}" />
        <polyline fill="none" stroke="${C.line}" stroke-width="2.5" points="${factPts.join(" ")}" />
        <text x="${padL + 4}" y="14" fill="${C.muted}" font-size="10">--- План (${m.planUnits} шт.)</text>
        <text x="${padL + 115}" y="14" fill="${C.line}" font-size="10">— Факт (${m.goodUnits.toFixed(1)} шт.)</text>
        ${labels}
      </svg>`;
}

/* ===================== Спагетти 2D ===================== */
function renderSpaghetti2D(m) {
    const svg = document.getElementById("spaghettiSvg");
    if (!svg) return;
    const cols = Math.max(...blocks.map(b => b.pos.col), 0) + 1;
    const rows = Math.max(...blocks.map(b => b.pos.row), 0) + 1;
    const W = cols * CELL_W + 2 * PAD;
    const H = rows * CELL_H + 2 * PAD;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.setAttribute("preserveAspectRatio", "xMinYMin meet");

    const centers = blocks.map(b => ({
        x: PAD + b.pos.col * CELL_W + CELL_W / 2,
        y: PAD + b.pos.row * CELL_H + CELL_H / 2
    }));

    const markerColors = ['#64748b', '#dc2626', '#d97706'];
    let defs = '<defs>';
    markerColors.forEach((c, i) => {
        defs += `<marker id="arr${i}" viewBox="0 0 10 10" refX="9" refY="5"
                       markerWidth="7" markerHeight="7" orient="auto-start-reverse">
        <path d="M 0 0 L 10 5 L 0 10 z" fill="${c}"/>
      </marker>`;
    });
    defs += '</defs>';

    let out = defs;
    for (let r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++)
            out += `<rect x="${PAD + c * CELL_W}" y="${PAD + r * CELL_H}" width="${CELL_W}" height="${CELL_H}"
                       fill="#fafbfc" stroke="#e2e8f0" stroke-dasharray="3,3" />`;

    const first = centers[0], last = centers[centers.length - 1];
    if (first) {
        const sx = Math.max(PAD + 20, first.x - CELL_W / 2 - 40);
        out += `<circle cx="${sx}" cy="${first.y}" r="8" fill="#0284c7" opacity="0.75"/>`;
        out += `<text x="${sx}" y="${first.y + 3}" text-anchor="middle" font-size="9" fill="#fff" font-weight="700">S</text>`;
    }

    for (let i = 0; i < blocks.length - 1; i++) {
        const a = centers[i], b = centers[i + 1];
        const dx = b.x - a.x, dy = b.y - a.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 10) continue;
        const offset = 60;
        const ax = a.x + (dx / dist) * offset;
        const ay = a.y + (dy / dist) * offset;
        const bx = b.x - (dx / dist) * offset;
        const by = b.y - (dy / dist) * offset;
        const mx = (ax + bx) / 2, my = (ay + by) / 2;
        const nx = -dy / dist, ny = dx / dist;
        const jitter = 14 * Math.sin(i * 2.7);
        const targetStatus = m.blockData[i + 1].status;
        const statusCfg = STATUS_COLORS[targetStatus.code] || STATUS_COLORS.ok;
        out += `<path d="M ${ax.toFixed(1)} ${ay.toFixed(1)} Q ${(mx + nx * jitter).toFixed(1)} ${(my + ny * jitter).toFixed(1)} ${bx.toFixed(1)} ${by.toFixed(1)}"
                     fill="none" stroke="${statusCfg.border}" stroke-width="2.2"
                     marker-end="url(#${statusCfg.marker})" opacity="0.85" />`;
    }

    if (last) {
        const ex = Math.min(W - 20, last.x + CELL_W / 2 + 40);
        out += `<line x1="${last.x + CELL_W / 2 - 20}" y1="${last.y}" x2="${ex - 12}" y2="${last.y}"
                     stroke="#15803d" stroke-width="2" marker-end="url(#arr0)"/>`;
        out += `<circle cx="${ex}" cy="${last.y}" r="8" fill="#15803d" opacity="0.9"/>`;
        out += `<text x="${ex}" y="${last.y + 3}" text-anchor="middle" font-size="9" fill="#fff" font-weight="700">C</text>`;
    }

    blocks.forEach((b, i) => {
        const bd = m.blockData[i];
        const statusCfg = STATUS_COLORS[bd.status.code] || STATUS_COLORS.ok;
        const badgeCfg = STATUS_BADGE[bd.status.code] || STATUS_BADGE.ok;
        const cx = centers[i].x, cy = centers[i].y;
        const Wp = 140, Hp = 120;
        const px = cx - Wp / 2, py = cy - Hp / 2;
        const shortName = bd.name.length > 16 ? bd.name.slice(0, 15) + "…" : bd.name;

        const swapD = blocks.length < 2, mergeD = i >= blocks.length - 1, delD = blocks.length <= 1;
        const btnH = 20, btnW = 22, gap = 4;
        const totalW = 5 * btnW + 4 * gap;
        const sx = cx - totalW / 2, sy = py + Hp - 24;
        const buttons = [
            { l: "⇄", f: `swapByFlow(${i})`, d: swapD, t: "Свап по потоку" },
            { l: "↔", f: `swapGridToggle(${i}, 'h')`, d: false, t: "Свап по горизонтали" },
            { l: "↕", f: `swapGridToggle(${i}, 'v')`, d: false, t: "Свап по вертикали" },
            { l: "⨝", f: `mergeWithNext(${i})`, d: mergeD, t: "Объединить со следующим" },
            { l: "×", f: `removeBlock(${i})`, d: delD, t: "Удалить" }
        ];
        let btns = "";
        buttons.forEach((btn, k) => {
            const bx = sx + k * (btnW + gap);
            const op = btn.d ? 0.35 : 1, cur = btn.d ? "not-allowed" : "pointer";
            const danger = btn.l === "×";
            btns += `<g style="cursor:${cur};opacity:${op}" onclick="${btn.d ? "" : btn.f}"><title>${btn.t}</title>
          <rect x="${bx}" y="${sy}" width="${btnW}" height="${btnH}" rx="3"
                fill="${danger ? '#fee2e2' : '#f1f5f9'}"
                stroke="${danger ? '#fca5a5' : '#cbd5e1'}" stroke-width="0.8"/>
          <text x="${bx + btnW / 2}" y="${sy + btnH / 2 + 4}" text-anchor="middle" font-size="12"
                fill="${danger ? '#b91c1c' : '#0f172a'}" pointer-events="none">${btn.l}</text></g>`;
        });

        const tooltip = `${badgeCfg.label} · TC=${bd.tc.toFixed(1)}с · K_загр=${bd.kLoad.toFixed(0)}% · S=${bd.S.toFixed(0)}с · Idle=${bd.idleCost.toFixed(0)}₽`;

        out += `<g>
        <title>${escapeHtml(tooltip)}</title>
        <rect x="${px}" y="${py}" width="${Wp}" height="${Hp}" rx="6"
              fill="${statusCfg.bg}" stroke="${statusCfg.border}" stroke-width="2.5"/>
        <text x="${cx}" y="${py + 14}" text-anchor="middle" font-size="9"
              fill="#94a3b8" font-weight="600" letter-spacing="1">ПОСТ ${i + 1}</text>
        <text x="${cx}" y="${py + 33}" text-anchor="middle" font-size="12" font-weight="700" fill="#0f172a">${escapeHtml(shortName)}</text>
        <text x="${cx}" y="${py + 50}" text-anchor="middle" font-size="12" font-weight="600"
              fill="${statusCfg.time}">~${bd.tc.toFixed(0)} с · ${bd.kLoad.toFixed(0)}%</text>
        <text x="${cx}" y="${py + 64}" text-anchor="middle" font-size="10" fill="#64748b">S: ${bd.S > 0 ? '+' : ''}${bd.S.toFixed(0)} с</text>
        <text x="${cx}" y="${py + 78}" text-anchor="middle" font-size="9" font-weight="600"
              fill="${statusCfg.border}">${badgeCfg.label}</text>
        ${btns}</g>`;
    });

    svg.innerHTML = out;
}

/* ===================== Табы ===================== */
function renderTabs() {
    const el = document.getElementById("pageTabs");
    if (!el) return;
    el.innerHTML = pages.map((p, i) => {
        const active = i === currentPageIdx ? "active" : "";
        const count = i === currentPageIdx ? blocks.length : p.blocks.length;
        const canClose = pages.length > 1;
        const hasImport = p.importedSnapshot ? "📁" : "";
        return `<div class="page-tab ${active}" onclick="switchPage(${i})" title="${escapeHtml(p.processName || p.title)}">
        <span>${hasImport} ${escapeHtml(p.title)}</span>
        <span class="page-tab-badge">${count} п.</span>
        ${canClose ? `<span class="close-btn" onclick="event.stopPropagation();deletePage(${i})">×</span>` : ''}
      </div>`;
    }).join("") + `<div class="page-tab page-tab-add" onclick="addPage()">+ Новая страница</div>`;
}

/* ===================== Рендер ===================== */
function render() {
    const m = computeMetrics();
    const headcount = m.tables + (Number(document.getElementById("logistCount").value) || 0)
        + (Number(document.getElementById("otkCount").value) || 0);
    const bepTxt = m.BEP === null ? "—" : `${m.BEP} шт.`;
    const bepTxtCls = m.BEP === null ? "bad" : (m.BEP <= m.planUnits ? "good" : "warn");

    const kpis = [
        { lbl: "Выручка", val: fmtRub(m.revenue), hint: `Годных: ${m.goodUnits.toFixed(1)}/${m.planUnits}`, cls: m.revenue > 0 ? "good" : "" },
        { lbl: "Полные затраты", val: fmtRub(m.totalCost), hint: `FC ${fmtRub(m.FC)} · VC ${fmtRub(m.VC)}`, cls: "" },
        { lbl: "EBIT", val: fmtRub(m.profit), hint: m.profit >= 0 ? "Прибыльно" : "Убыток", cls: m.profit >= 0 ? "good" : "bad" },
        { lbl: "Себестоимость 1 шт.", val: m.goodUnits > 0 ? fmtRub(m.unitCost) : "—", hint: `Цена ${fmtRub(Number(document.getElementById("priceRub").value) || 0)}`, cls: "" },
        { lbl: "БЕП", val: bepTxt, hint: `Маржа/шт. ${fmtRub(m.marginUnit)}`, cls: bepTxtCls },
        { lbl: "Узкое место (TC_line)", val: `${m.maxCycle.toFixed(1)} сек`, hint: `Такт ${m.taktSec.toFixed(0)} с`, cls: m.maxCycle <= m.taktSec ? "good" : "bad" },
        { lbl: "LBE (баланс линии)", val: m.LBE.toFixed(1) + "%", hint: "ΣTC / (N·TC_line) · 100%", cls: m.LBE >= 70 ? "good" : m.LBE >= 50 ? "warn" : "bad" },
        { lbl: "Total Idle Cost", val: fmtRub(m.totalIdleCost), hint: "Σ простоев × ставка", cls: m.totalIdleCost > 0 ? "warn" : "good" },
        { lbl: "ВПП участка", val: `${m.sumLeadMin.toFixed(2)} мин`, hint: `Разгон ${m.rampUpSec.toFixed(0)} с`, cls: "" },
        { lbl: "Пробег линии", val: `${m.totalDistM.toFixed(1)} м`, hint: `Логист ${(m.totalDistM / SPEED_M_S).toFixed(0)} с`, cls: "" },
        { lbl: "ДС (добавл. ст-ть)", val: fmtRub(m.DS), hint: "EBIT + ФОТ", cls: m.DS >= 0 ? "good" : "bad" },
        { lbl: "ПТ (производит.)", val: fmtRub(m.PT), hint: `на ${headcount} чел.`, cls: "" }
    ];
    document.getElementById("kpis").innerHTML = kpis.map(k =>
        `<div class="kpi"><div class="lbl">${k.lbl}</div><div class="val ${k.cls}">${k.val}</div><div class="hint">${k.hint}</div></div>`
    ).join("");

    document.getElementById("blocksBody").innerHTML = m.blockData.map((bd, i) => {
        const badgeCfg = STATUS_BADGE[bd.status.code] || STATUS_BADGE.ok;
        const dtTxt = i === 0 ? "—" : (bd.dt > 0 ? "+" : "") + bd.dt.toFixed(0);
        const distTxt = i === 0 ? "—" : `${bd.distM.toFixed(1)} м`;
        return `<tr>
        <td>${i + 1}</td>
        <td><input class="wide" type="text" value="${escapeHtml(blocks[i].name)}" onchange="blocks[${i}].name=this.value;render()" /></td>
        <td><input class="narrow" type="number" min="0" step="1" value="${blocks[i].baseTime}" onchange="blocks[${i}].baseTime=Math.max(0,Number(this.value)||0);render()" /></td>
        <td><input class="narrow" type="number" min="1" step="1" value="${blocks[i].operators}" onchange="blocks[${i}].operators=Math.max(1,Number(this.value)||1);render()" /></td>
        <td><input class="narrow" type="number" min="0.1" step="0.1" value="${blocks[i].speedup}" onchange="blocks[${i}].speedup=Math.max(0.01,Number(this.value)||1);render()" /></td>
        <td><input class="narrow" type="number" min="0" step="1" value="${blocks[i].downtime}" onchange="blocks[${i}].downtime=Math.max(0,Number(this.value)||0);render()" /></td>
        <td><input class="narrow" type="number" step="0.5" min="0" max="99" value="${blocks[i].scrap}" onchange="blocks[${i}].scrap=Math.max(0,Math.min(99,Number(this.value)||0));render()" /></td>
        <td><b>${bd.tc.toFixed(1)}</b></td>
        <td class="${bd.kLoad > 100 ? 'bad' : bd.kLoad < m.underloadThreshold ? 'warn' : 'good'}">${bd.kLoad.toFixed(0)}%</td>
        <td>${dtTxt}</td>
        <td>${bd.wSync.toFixed(0)}</td>
        <td>${distTxt}</td>
        <td>${(bd.cumulativeVPP / 60).toFixed(2)}</td>
        <td class="warn">${bd.idleCost.toFixed(0)} ₽</td>
        <td><span class="badge ${badgeCfg.cls}">${badgeCfg.label}</span></td>
        <td><button class="btn sec" type="button" onclick="removeBlock(${i})" style="padding:4px 8px">×</button></td>
      </tr>`;
    }).join("");

    renderCharts(m);
    renderSpaghetti2D(m);
    renderGraphPanel();   // NEW
    const badge = document.querySelector(`.page-tab.active .page-tab-badge`);
    if (badge) badge.textContent = `${blocks.length} п.`;
    updateResetBtnLabel();
    saveState();
}

function calcIdealPrice() {
    const g = id => Number(document.getElementById(id).value) || 0;
    const areaRate = g("areaRate") || 2200, tableRate = g("tableRate") || 7000;
    const baseTools = g("baseTools") || 10000;
    const pneumoCost = g("pneumoCost") || 1800, testStandCost = g("testStandCost") || 3500;
    const overhead = g("overhead") || 180000, baseSalary = g("baseSalary") || 4500;
    const socialPct = (g("socialTaxPct") || 30) / 100, piecePct = (g("pieceBonusPct") || 10) / 100;
    const matRub = g("matRub") || 22000, packRub = g("packRub") || 1500, powerCost = g("powerCost") || 800;
    const plan = Math.max(1, g("planUnits") || 16);
    const ops = 5, area = 32;
    const FC = area * areaRate + ops * tableRate + baseTools + pneumoCost + testStandCost
        + overhead + ops * baseSalary * (1 + socialPct);
    const VC_ed = matRub + packRub + powerCost + ops * matRub * piecePct * (1 + socialPct);
    const P = Math.round((FC / plan + VC_ed) * 1.25);
    document.getElementById("priceRub").value = P;
    setStatus(`Цена БЕП идеала (5 постов, ${plan} шт.): ${P.toLocaleString("ru-RU")} ₽.`, "ok");
    render();
}

/* ===================== Инициализация ===================== */
document.getElementById("tableFileInput").addEventListener("change", handleTableFileUpload);
document.querySelectorAll(".tariffs input, .tariffs select").forEach(el =>
    el.addEventListener("input", render));

__skipNextSave = true;
if (!loadState()) {
    pages.push(makeNewPage("Процесс 1"));
    currentPageIdx = 0;
}
applyPageToDom(currentPageIdx);
__skipNextSave = false;

/* ============================================================
   ГРАФ ПОТОКОВ — минималистичная версия
   Узел = круг с ID (P01, WH, CLIENT), под кругом — цикл в сек.
   Ребро = стрелка с весом (WIP, тыс. ₽) по центру.
   ============================================================ */

const SECTION_HEADER_KEYS = [
    "source_station_id", "target_station_id",
    "from_station_id", "to_station_id",
    "op_id", "std_duration_sec", "eff_cycle_sec", "downtime_sec",
    "station_id", "station_name", "operators_count",
    "scenario_id", "scenario_name", "scenario_type", "status",
    "x_m", "y_m", "length_m", "width_m",
    "step_no", "transfer_type", "trips_per_shift",
    "process_code", "resource_code", "bom_code", "loss_type",
    "planned_takt_sec", "target_output_units", "shift_duration_sec",
    "wip_value_k_rub", "batch_size", "transfer_delay_sec"
];

// Все строки-шапки на листе. Порог 2 (а не 3!) — иначе 5А scenarios не ловится.
function parseSheetSections(rawRows) {
    const headerIdxs = [];
    for (let i = 0; i < rawRows.length; i++) {
        const row = rawRows[i];
        if (!row || !row.length) continue;
        const cells = row.map(c => String(c ?? "").trim().toLowerCase());
        let matches = 0;
        for (const key of SECTION_HEADER_KEYS) {
            if (cells.some(c => c === key)) matches++;
        }
        if (matches >= 2) headerIdxs.push(i);
    }
    const sections = [];
    for (let k = 0; k < headerIdxs.length; k++) {
        const hi = headerIdxs[k];
        const nextHi = (k + 1 < headerIdxs.length) ? headerIdxs[k + 1] : rawRows.length;
        const headers = rawRows[hi].map(h => String(h ?? "").trim());
        const rows = [];
        for (let i = hi + 1; i < nextHi; i++) {
            const r = rawRows[i];
            if (!r) continue;
            const obj = {};
            headers.forEach((h, idx) => { if (h) obj[h] = r[idx] ?? ""; });
            if (Object.values(obj).some(v => v !== "" && v != null)) rows.push(obj);
        }
        if (rows.length) sections.push({ headers, rows });
    }
    return sections;
}

function classifySection(headers) {
    const h = headers.map(x => String(x || "").toLowerCase().trim());
    const has = (k) => h.includes(k);
    if (has("source_station_id") && has("target_station_id")) return "edges";
    if (has("op_id") && (has("std_duration_sec") || has("eff_cycle_sec"))) return "operations";
    if (has("process_code")) return "processes";
    if (has("resource_code")) return "resources";
    if (has("bom_code")) return "bom";
    if (has("loss_type")) return "losses";
    if (has("scenario_id") && has("scenario_type")) return "scenarios";
    if (has("x_m") && has("y_m")) return "layout";
    if (has("step_no") && (has("from_station_id") || has("from_station"))) return "routes";
    if (has("station_id") && has("station_name") && (has("operators_count") || has("operators"))) return "workstations";
    return "unknown";
}

function buildGraphForScenario(graphData, scenario) {
    const scenarioId = String(scenario.scenario_id || "").trim();
    const type = String(scenario.scenario_type || "").trim().toLowerCase();
    const status = String(scenario.status || "").trim().toLowerCase();

    const filterByScenario = (arr) => (arr || []).filter(r =>
        String(r.scenario_id || "").trim() === scenarioId);

    const workstations = filterByScenario(graphData.workstations);
    const operations   = filterByScenario(graphData.operations);
    const edgesRaw     = filterByScenario(graphData.edges);
    const layout       = filterByScenario(graphData.layout);
    const routes       = filterByScenario(graphData.routes);

    const nodeMap = new Map();

    function ensureNode(id, defaults = {}) {
        const key = String(id || "").trim().toUpperCase();
        if (!key) return null;
        if (!nodeMap.has(key)) {
            nodeMap.set(key, {
                id: key,
                name: defaults.name || key,
                cycle: 0, x: null, y: null,
                kind: defaults.kind || "post",
                opsCount: 0
            });
        } else {
            const n = nodeMap.get(key);
            if (defaults.name && n.name === key && String(defaults.name).trim() !== key) {
                n.name = defaults.name;
            }
            if (defaults.kind && n.kind === "post" && defaults.kind !== "post") {
                n.kind = defaults.kind;
            }
        }
        return nodeMap.get(key);
    }

    // 1. Workstations → узлы
    workstations.forEach(w => ensureNode(w.station_id, { name: w.station_name }));

    // 2. Layout → координаты (numOrNull: "" → null, а не 0)
    layout.forEach(l => {
        const n = ensureNode(l.station_id, { name: l.station_name });
        if (!n) return;
        const x = numOrNull(l.x_m);
        const y = numOrNull(l.y_m);
        if (x !== null) n.x = x;
        if (y !== null) n.y = y;
    });

    // 3. Узлы из концов рёбер (routes и process_edges)
    routes.forEach(r => {
        ensureNode(r.from_station_id);
        ensureNode(r.to_station_id);
    });
    edgesRaw.forEach(e => {
        ensureNode(e.source_station_id);
        ensureNode(e.target_station_id);
    });

    // 4. Operations → вес узла (цикл = Σ(std + downtime))
    operations.forEach(op => {
        const sid = String(op.station_id || "").trim();
        if (!sid) return;
        const n = ensureNode(sid, { name: sid });
        if (!n) return;
        const std = parseNumberClean(op.std_duration_sec, 0);
        const dt  = parseNumberClean(op.downtime_sec, 0);
        n.cycle += std + dt;
        n.opsCount += 1;
    });

    // 5. Терминальные узлы
    nodeMap.forEach(n => {
        const up = n.id.toUpperCase();
        if (up === "WH" || up === "СКЛАД") { n.kind = "source"; n.cycle = 0; }
        if (up === "CLIENT" || up === "КЛИЕНТ") { n.kind = "sink"; n.cycle = 0; }
    });

    // 6. Рёбра: приоритет routes (spaghetti_routes) → process_edges → fallback
    let graphEdges = [];

    if (routes.length) {
        const map = new Map();
        routes.forEach(r => {
            const from = String(r.from_station_id || "").trim().toUpperCase();
            const to   = String(r.to_station_id   || "").trim().toUpperCase();
            if (!from || !to) return;

            // euclid_dist_m может быть формулой и не вычислиться — пробуем координаты
            let dist = parseNumberClean(r.euclid_dist_m, 0);
            if (!(dist > 0)) {
                const x1 = numOrNull(r.x1_m), y1 = numOrNull(r.y1_m);
                const x2 = numOrNull(r.x2_m), y2 = numOrNull(r.y2_m);
                if (x1 !== null && y1 !== null && x2 !== null && y2 !== null) {
                    dist = Math.hypot(x2 - x1, y2 - y1);
                }
            }
            const time = parseNumberClean(r.travel_time_sec, 0);
            const totalDist = parseNumberClean(r.total_dist_m, 0);
            const trips = parseNumberClean(r.trips_per_shift, 0);
            const mode = String(r.transfer_type || "").trim();

            const key = from + "|" + to;
            if (!map.has(key)) {
                const weight = dist > 0 ? dist : (time > 0 ? time : 0);
                const unit = dist > 0 ? "м" : (time > 0 ? "с" : "");
                map.set(key, { from, to, weight, unit, dist, time, totalDist, trips, mode });
            } else {
                const cur = map.get(key);
                cur.dist += dist;
                cur.time += time;
                cur.totalDist += totalDist;
                cur.trips += trips;
                if (cur.weight === 0 && dist > 0) { cur.weight = dist; cur.unit = "м"; }
                else if (cur.weight === 0 && time > 0) { cur.weight = time; cur.unit = "с"; }
            }
        });
        graphEdges = Array.from(map.values());
    } else if (edgesRaw.length) {
        graphEdges = edgesRaw.map(e => ({
            from: String(e.source_station_id || "").trim().toUpperCase(),
            to:   String(e.target_station_id || "").trim().toUpperCase(),
            weight: parseNumberClean(e.wip_value_k_rub, 0),
            unit: "к",
            mode: String(e.transfer_mode || "").trim()
        })).filter(e => e.from && e.to);
    } else if (operations.length) {
        // Fallback: линейная цепочка по seq_order
        const opsByStation = new Map();
        operations.forEach(op => {
            const sid = String(op.station_id || "").trim().toUpperCase();
            if (!sid) return;
            if (!opsByStation.has(sid)) opsByStation.set(sid, []);
            opsByStation.get(sid).push(op);
        });
        const chain = [];
        opsByStation.forEach((ops, sid) => {
            const minSeq = Math.min(...ops.map(o => parseNumberClean(o.seq_order, 999)));
            chain.push({ sid, minSeq });
        });
        chain.sort((a, b) => a.minSeq - b.minSeq);
        const ordered = chain.map(c => c.sid);
        if (ordered.length) {
            ensureNode("WH", { name: "Склад", kind: "source" });
            ensureNode("CLIENT", { name: "Клиент", kind: "sink" });
            ordered.forEach(sid => ensureNode(sid, { name: sid }));
            graphEdges.push({ from: "WH", to: ordered[0], weight: 0, unit: "", mode: "" });
            for (let i = 0; i < ordered.length - 1; i++) {
                graphEdges.push({ from: ordered[i], to: ordered[i + 1], weight: 0, unit: "", mode: "" });
            }
            graphEdges.push({ from: ordered[ordered.length - 1], to: "CLIENT", weight: 0, unit: "", mode: "" });
        }
    }

    return {
        id: scenarioId,
        name: scenario.scenario_name || scenarioId,
        type, status,
        nodes: Array.from(nodeMap.values()),
        edges: graphEdges
    };
}

function buildAllScenarioGraphs(graphData) {
    const list = graphData.scenarios || [];
    if (!list.length) return null;
    const scenarios = [];
    for (const sc of list) {
        const g = buildGraphForScenario(graphData, sc);
        if (g && g.nodes.length) scenarios.push(g);
    }
    if (!scenarios.length) return null;
    let activeIdx = scenarios.findIndex(s => s.status === "approved");
    if (activeIdx < 0) activeIdx = scenarios.findIndex(s => s.type === "to_be");
    if (activeIdx < 0) activeIdx = 0;
    return { scenarios, activeIdx };
}

/* ===================== Отрисовка минималистичного графа ===================== */

function onGraphScenarioChange() {
    const page = pages[currentPageIdx];
    if (!page || !page.graph) return;
    const sel = document.getElementById("graphScenarioSelect");
    if (!sel) return;
    page.graph.activeIdx = Number(sel.value) || 0;
    renderGraphPanel();
}

function renderGraph(scenario, threshold, underloadPct) {
    const svg = document.getElementById("graphSvg");
    if (!svg) return;

    const nodes = (scenario.nodes || []).map(n => ({ ...n }));
    const edges = (scenario.edges || []).map(e => ({ ...e }));
    if (!nodes.length) { svg.innerHTML = ""; return; }

    const nodeById = new Map(nodes.map(n => [n.id, n]));
    const validEdges = edges.filter(e =>
        nodeById.has(e.from) && nodeById.has(e.to) && e.from !== e.to);

    /* ---------- 1. Послойная раскладка (longest path от истоков) ---------- */
    const outAdj = new Map(nodes.map(n => [n.id, []]));
    const inDeg = new Map(nodes.map(n => [n.id, 0]));
    validEdges.forEach(e => {
        outAdj.get(e.from).push(e.to);
        inDeg.set(e.to, (inDeg.get(e.to) || 0) + 1);
    });

    const layer = new Map();
    const indegTmp = new Map(inDeg);
    const queue = [];
    const enqueued = new Set();

    nodes.forEach(n => {
        if ((indegTmp.get(n.id) || 0) === 0) {
            layer.set(n.id, 0);
            queue.push(n.id);
            enqueued.add(n.id);
        }
    });

    // Если цикл / нет истоков — стартуем с первого
    if (!queue.length) {
        layer.set(nodes[0].id, 0);
        queue.push(nodes[0].id);
        enqueued.add(nodes[0].id);
    }

    let qHead = 0;
    while (qHead < queue.length) {
        const u = queue[qHead++];
        const lu = layer.get(u) || 0;
        for (const v of outAdj.get(u)) {
            layer.set(v, Math.max(layer.get(v) ?? 0, lu + 1));
            indegTmp.set(v, (indegTmp.get(v) || 0) - 1);
            if (indegTmp.get(v) <= 0 && !enqueued.has(v)) {
                queue.push(v);
                enqueued.add(v);
            }
        }
    }

    // Непосещённые (циклы) — в конец
    let maxLayer = -1;
    layer.forEach(l => { if (l > maxLayer) maxLayer = l; });
    nodes.forEach(n => {
        if (!layer.has(n.id)) {
            maxLayer++;
            layer.set(n.id, maxLayer);
        }
    });

    // Группировка по слоям
    const layersMap = new Map();
    nodes.forEach(n => {
        const l = layer.get(n.id);
        if (!layersMap.has(l)) layersMap.set(l, []);
        layersMap.get(l).push(n);
    });
    const layerKeys = Array.from(layersMap.keys()).sort((a, b) => a - b);

    // Упорядочивание внутри слоя (по ID), + один проход barycenter
    layerKeys.forEach(l => layersMap.get(l).sort((a, b) => String(a.id).localeCompare(String(b.id))));
    const posIndex = new Map();
    layerKeys.forEach(l => layersMap.get(l).forEach((n, i) => posIndex.set(n.id, i)));

    layerKeys.slice(1).forEach(l => {
        layersMap.get(l).forEach(n => {
            const preds = validEdges.filter(e => e.to === n.id)
                .map(e => posIndex.get(e.from))
                .filter(v => v !== undefined);
            n._bary = preds.length ? preds.reduce((a, b) => a + b, 0) / preds.length : posIndex.get(n.id) || 0;
        });
        layersMap.get(l).sort((a, b) => a._bary - b._bary);
        layersMap.get(l).forEach((n, i) => posIndex.set(n.id, i));
    });

    /* ---------- 2. Координаты: X = слой, Y = позиция в слое ---------- */
    const R = 28;
    const X_STEP = 165;
    const Y_STEP = 115;
    const PAD = 65;

    let minY = Infinity, maxY = -Infinity;
    layerKeys.forEach(l => {
        const arr = layersMap.get(l);
        const count = arr.length;
        arr.forEach((n, i) => {
            n.x = l * X_STEP;
            n.y = (i - (count - 1) / 2) * Y_STEP;
            if (n.y < minY) minY = n.y;
            if (n.y > maxY) maxY = n.y;
        });
    });
    if (!Number.isFinite(minY)) { minY = 0; maxY = 0; }

    const maxL = Math.max(...layerKeys);
    const W = Math.max(700, maxL * X_STEP + 2 * PAD + 40);
    const H = Math.max(380, maxY - minY + 2 * PAD);

    const offsetX = PAD + 20;
    const offsetY = PAD - minY;

    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.setAttribute("preserveAspectRatio", "xMidYMid meet");

    const toSvg = (n) => ({
        x: offsetX + n.x,
        y: offsetY + n.y
    });

    /* ---------- 3. Статусы ---------- */
    function nodeStatus(n) {
        if (n.kind === "source" || n.kind === "sink") return "ok";
        if (n.cycle > threshold) return "bottleneck";
        if (n.cycle > 0 && n.cycle < threshold * (underloadPct / 100)) return "structural";
        return "ok";
    }
    const CFG = {
        bottleneck: { border: '#dc2626', bg: '#fee2e2', text: '#b91c1c' },
        structural: { border: '#d97706', bg: '#fef3c7', text: '#b45309' },
        ok:         { border: '#64748b', bg: '#f1f5f9', text: '#0f172a' }
    };

    /* ---------- 4. Отрисовка рёбер (дуги + веер из одного узла) ---------- */
    let out = `<defs>
      <marker id="garr" viewBox="0 0 10 10" refX="8.5" refY="5"
              markerWidth="7" markerHeight="7" orient="auto-start-reverse">
        <path d="M 0 0 L 10 5 L 0 10 z" fill="#475569"/>
      </marker>
    </defs>`;

    const outCount = new Map(), inCount = new Map();
    validEdges.forEach(e => {
        outCount.set(e.from, (outCount.get(e.from) || 0) + 1);
        inCount.set(e.to, (inCount.get(e.to) || 0) + 1);
    });
    const outSeen = new Map(), inSeen = new Map();
    let longEdgeIdx = 0;

    validEdges.forEach(e => {
        const a = nodeById.get(e.from);
        const b = nodeById.get(e.to);
        const pa = toSvg(a), pb = toSvg(b);

        const dx0 = pb.x - pa.x, dy0 = pb.y - pa.y;
        const dist0 = Math.hypot(dx0, dy0) || 1;
        const baseAng = Math.atan2(dy0, dx0);

        // Веер: если из узла >1 рёбер — раздвигаем точки старта/финиша
        const oc = outCount.get(e.from) || 1;
        const oi = outSeen.get(e.from) || 0;
        outSeen.set(e.from, oi + 1);
        const fanOut = oc > 1 ? (oi - (oc - 1) / 2) * 0.45 : 0; // радианы

        const ic = inCount.get(e.to) || 1;
        const ii = inSeen.get(e.to) || 0;
        inSeen.set(e.to, ii + 1);
        const fanIn = ic > 1 ? (ii - (ic - 1) / 2) * 0.45 : 0;

        const angOut = baseAng + fanOut;
        const angIn = baseAng + Math.PI + fanIn;

        const x1 = pa.x + Math.cos(angOut) * (R + 4);
        const y1 = pa.y + Math.sin(angOut) * (R + 4);
        const x2 = pb.x + Math.cos(angIn) * (R + 6);
        const y2 = pb.y + Math.sin(angIn) * (R + 6);

        const span = (layer.get(e.to) ?? 0) - (layer.get(e.from) ?? 0);

        // Дуга для «длинных» рёбер, перепрыгивающих через слой
        let arch = 0;
        if (span > 1) {
            const mag = 32 + (span - 1) * 38;
            const sign = (longEdgeIdx % 2 === 0) ? -1 : 1;
            arch = mag * sign;
            longEdgeIdx++;
        }

        const cx1 = x1 + (x2 - x1) * 0.35;
        const cy1 = y1 + (y2 - y1) * 0.1 + arch;
        const cx2 = x1 + (x2 - x1) * 0.65;
        const cy2 = y1 + (y2 - y1) * 0.1 + arch;

        const mx = 0.125 * x1 + 0.375 * cx1 + 0.375 * cx2 + 0.125 * x2;
        const my = 0.125 * y1 + 0.375 * cy1 + 0.375 * cy2 + 0.125 * y2;

        const w = (e.weight !== undefined ? e.weight : (e.wip || 0)) || 0;
        const unit = e.unit || (e.wip ? "к" : "");
        const suffix = unit ? (unit === "к" ? "к" : " " + unit) : "";

        const edgeTitle = `${e.from} → ${e.to}` +
            (e.mode ? ` · ${e.mode}` : "") +
            (w > 0 ? ` · ${w}${suffix}` : "");

        out += `<g>
          <title>${escapeHtml(edgeTitle)}</title>
          <path d="M ${x1.toFixed(1)} ${y1.toFixed(1)}
                   C ${cx1.toFixed(1)} ${cy1.toFixed(1)},
                     ${cx2.toFixed(1)} ${cy2.toFixed(1)},
                     ${x2.toFixed(1)} ${y2.toFixed(1)}"
                fill="none" stroke="#64748b" stroke-width="1.8"
                marker-end="url(#garr)"/>
        </g>`;

        if (w > 0) {
            const label = w >= 10 ? w.toFixed(0) : w.toFixed(1);
            out += `<g>
              <rect x="${(mx - 22).toFixed(1)}" y="${(my - 9).toFixed(1)}"
                    width="44" height="18" rx="9"
                    fill="#ffffff" stroke="#cbd5e1" stroke-width="1"/>
              <text x="${mx.toFixed(1)}" y="${(my + 4).toFixed(1)}"
                    text-anchor="middle" font-size="11"
                    fill="#334155" font-weight="600">${label}${suffix}</text>
            </g>`;
        }
    });

    /* ---------- 5. Отрисовка узлов (круги поверх) ---------- */
    nodes.forEach(n => {
        const status = nodeStatus(n);
        const cfg = CFG[status];
        const p = toSvg(n);

        let label;
        if (n.kind === "source") label = "WH";
        else if (n.kind === "sink") label = "CLIENT";
        else label = n.id;

        let display = label;
        if (display.length > 7) display = display.slice(0, 6) + "…";
        const fontSize = display.length > 5 ? 10 : display.length > 3 ? 12 : 14;

        const tooltip = `${n.id} — ${n.name}
Цикл: ${n.cycle.toFixed(1)} с · Порог: ${threshold} с · Операций: ${n.opsCount}`;

        out += `<g>
          <title>${escapeHtml(tooltip)}</title>
          <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${R}"
                  fill="${cfg.bg}" stroke="${cfg.border}" stroke-width="2.5"/>
          <text x="${p.x.toFixed(1)}" y="${(p.y + fontSize * 0.35).toFixed(1)}"
                text-anchor="middle" font-size="${fontSize}" font-weight="700"
                fill="${cfg.text}">${escapeHtml(display)}</text>`;

        if (n.kind === "post" && n.cycle > 0) {
            out += `<text x="${p.x.toFixed(1)}" y="${(p.y + R + 14).toFixed(1)}"
                    text-anchor="middle" font-size="10" fill="${cfg.border}"
                    font-weight="600">${n.cycle.toFixed(0)} с</text>`;
        }
        out += `</g>`;
    });

    svg.innerHTML = out;
}

function renderGraphPanel() {
    const panel = document.getElementById("graphPanel");
    if (!panel) return;
    const page = pages[currentPageIdx];
    const graph = page && page.graph;

    const spagPanel = document.getElementById("spaghettiPanel");
    const hasGraph = !!(graph && graph.scenarios && graph.scenarios.length);

    if (spagPanel) spagPanel.style.display = hasGraph ? "none" : "block";
    if (!hasGraph) { panel.style.display = "none"; return; }
    panel.style.display = "block";

    const sel = document.getElementById("graphScenarioSelect");
    if (sel) {
        sel.innerHTML = graph.scenarios.map((s, i) => {
            const typeLabel = { as_is: "As-Is", ideal: "Ideal", to_be: "To-Be" }[s.type] || "?";
            return `<option value="${i}">${escapeHtml(s.name || s.id)} (${typeLabel})</option>`;
        }).join("");
        sel.value = String(graph.activeIdx || 0);
    }

    const active = graph.scenarios[graph.activeIdx || 0];
    if (!active) return;

    const thresholdEl = document.getElementById("graphThreshold");
    const threshold = thresholdEl ? Math.max(0, Number(thresholdEl.value) || 0) : 105;
    const underloadEl = document.getElementById("underloadThreshold");
    const underloadPct = underloadEl ? (Number(underloadEl.value) || 60) : 60;

    renderGraph(active, threshold, underloadPct);

    const info = document.getElementById("graphScenarioInfo");
    if (info) {
        const typeLabel = { as_is: "As-Is", ideal: "Ideal", to_be: "To-Be" }[active.type] || "?";
        info.textContent = `${active.id} · ${typeLabel} · ${active.status || ""}`;
    }
}