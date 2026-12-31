// Pi model picker: three panes for providers, models, and model details.
// Open it with /model-ui or Ctrl+Shift+M.
// Navigate with ↑/↓ and ←/→ (or Tab), apply with Enter, cancel with Esc.
// Ctrl+S saves the highlighted model as the global default, Ctrl+Shift+S as the project default.
// The inspector shows the configured per-model thinking level when settings define one.
// Models with a configured level print it after the name; the inspector places it on the model's scale.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { CONFIG_DIR_NAME, getAgentDir, SettingsManager } from "@earendil-works/pi-coding-agent";
import { clampThinkingLevel, getSupportedThinkingLevels, type Api, type Model, type ModelThinkingLevel } from "@earendil-works/pi-ai";
import { Key, matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

type PickerModel = Model<Api>;

type SaveScope = "global" | "project";

type PickerResult = { model: PickerModel; persist?: SaveScope };

type SavedDefaults = {
  global: string | undefined;
  project: string | undefined;
  thinkingLevels: Record<string, ModelThinkingLevel>;
};

const modelRef = (model: PickerModel): string => `${model.provider}/${model.id}`;

const MAGPIE_PROVIDERS = new Set(["magpie"]);
type ProviderEntry = { key: string; label: string; models: PickerModel[] };

const MAGPIE_SOURCES = new Set([
  "Cursor",
  "iKunCode",
  "MiniMax (China)",
  "OpenCode Zen Free",
  "Sidrune AI",
  "Volcengine Ark",
]);

const modelSource = (model: PickerModel): string => {
  const separator = model.name.lastIndexOf(" · ");
  if (separator >= 0) {
    const source = model.name.slice(separator + 3);
    return source === "routing group" ? "Router" : source;
  }
  return MAGPIE_SOURCES.has(model.name) ? model.name : "Other";
};

/** Marker column width: session model, global default, and project default, separated by spaces. */
const MARKER_WIDTH = 5;

/** Lines the picker draws around the table body: borders, title, status lines, header, and footer. */
const CHROME_ROWS = 12;
const DETAIL_ROWS = 25;
const MIN_TABLE_WIDTH = 63;
const MIN_TABLE_HEIGHT = 18;

type PickerTheme = {
  fg(color: "accent" | "muted" | "dim" | "text" | "success" | "warning" | "border", text: string): string;
  bg(color: "selectedBg", text: string): string;
  bold(text: string): string;
};

const formatTokens = (tokens: number): string => {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(tokens % 1_000_000 === 0 ? 0 : 1)}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}K`;
  return String(tokens);
};

const formatRate = (rate: number): string => `$${rate.toLocaleString("en-US", { maximumFractionDigits: 3 })}/M`;

class ModelPicker {
  private providerIndex: number;
  private providerScroll = 0;
  private modelIndex = 0;
  private modelScroll = 0;
  private column: "provider" | "model" = "provider";
  private readonly requiredRows: number;
  private readonly providerRows: Array<{ title?: string; entry?: ProviderEntry; spacer?: boolean }>;
  private readonly entries: ProviderEntry[];

  constructor(
    byProvider: Map<string, PickerModel[]>,
    providers: string[],
    private readonly current: PickerModel | undefined,
    private readonly defaults: SavedDefaults,
    private readonly terminalRows: () => number,
    private readonly theme: PickerTheme,
    private readonly onSelect: (model: PickerModel) => void,
    private readonly onSave: (model: PickerModel, scope: SaveScope) => void,
    private readonly onCancel: () => void,
  ) {
    const localEntries = providers.filter((provider) => !MAGPIE_PROVIDERS.has(provider)).map((provider) => ({
      key: provider,
      label: provider,
      models: byProvider.get(provider) ?? [],
    }));
    const magpieModels = byProvider.get("magpie") ?? [];
    const sourceGroups = new Map<string, PickerModel[]>();
    for (const model of magpieModels) {
      const source = modelSource(model);
      const group = sourceGroups.get(source) ?? [];
      group.push(model);
      sourceGroups.set(source, group);
    }
    const magpieEntries = [...sourceGroups]
      .map(([source, sourceModels]) => ({
        key: `magpie/${source}`,
        label: source,
        models: sourceModels,
      }))
      .sort((a, b) => Number(b.label === "Router") - Number(a.label === "Router"));
    this.entries = [...magpieEntries, ...localEntries];
    this.providerRows = magpieModels.length
      ? [
          { title: "Magpie" },
          ...magpieEntries.map((entry) => ({ entry })),
          ...(localEntries.length ? [{ spacer: true }, { title: "Local" }, ...localEntries.map((entry) => ({ entry }))] : []),
        ]
      : localEntries.map((entry) => ({ entry }));
    const currentEntry = this.entries.findIndex((entry) => entry.models.some((model) => model.provider === current?.provider && model.id === current.id));
    this.providerIndex = Math.max(0, currentEntry);
    const currentIndex = this.models.findIndex((model) => model.provider === current?.provider && model.id === current.id);
    this.modelIndex = Math.max(0, currentIndex);
    this.requiredRows = this.measureRows();
    this.updateViewport();
  }

  private measureRows(): number {
    return this.entries.reduce((rows, entry) => Math.max(rows, entry.models.length), Math.max(DETAIL_ROWS, this.providerRows.length));
  }

  /** Table body height: the tallest content, clamped to the terminal so a resize still fits. */
  private get bodyRows(): number {
    const chrome = this.compact ? 3 : CHROME_ROWS;
    return Math.min(this.requiredRows, Math.max(1, this.terminalRows() - chrome));
  }

  private get entry(): ProviderEntry | undefined {
    return this.entries[this.providerIndex];
  }

  private get provider(): string {
    return this.entry?.key ?? "";
  }

  private get models(): PickerModel[] {
    return this.entry?.models ?? [];
  }

  private get selected(): PickerModel | undefined {
    return this.models[this.modelIndex];
  }

  private markers(model: PickerModel): string {
    const ref = modelRef(model);
    return [
      this.current?.provider === model.provider && this.current.id === model.id ? "●" : "",
      this.defaults.global === ref ? "◆" : "",
      this.defaults.project === ref ? "▲" : "",
    ].filter(Boolean).join(" ").padEnd(MARKER_WIDTH);
  }

  private compact = false;
  private showDetails = false;
  private detailScroll = 0;

  handleInput(data: string): void {
    if (matchesKey(data, Key.escape) || matchesKey(data, Key.ctrl("c"))) {
      this.onCancel();
      return;
    }

    if (matchesKey(data, "i")) {
      this.showDetails = !this.showDetails;
      return;
    }
    if (this.showDetails && (matchesKey(data, Key.up) || matchesKey(data, Key.down))) {
      this.detailScroll = Math.max(0, this.detailScroll + (matchesKey(data, Key.down) ? 1 : -1));
      return;
    }

    if (matchesKey(data, Key.pageDown) || matchesKey(data, Key.pageUp)) {
      const step = Math.max(1, this.bodyRows - 1);
      if (this.compact && !this.showDetails) {
        this.showDetails = true;
      } else {
        this.detailScroll = Math.max(0, this.detailScroll + (matchesKey(data, Key.pageDown) ? step : -step));
      }
      return;
    }

    if (matchesKey(data, Key.left) || matchesKey(data, Key.right) || matchesKey(data, Key.tab) ||
        matchesKey(data, Key.up) || matchesKey(data, Key.down)) {
      this.showDetails = false;
      this.detailScroll = 0;
    }
    if (matchesKey(data, Key.left)) {
      this.column = "provider";
      return;
    }
    if (matchesKey(data, Key.right)) {
      this.column = "model";
      return;
    }
    if (matchesKey(data, Key.tab)) {
      this.column = this.column === "provider" ? "model" : "provider";
      return;
    }
    if (matchesKey(data, Key.up)) {
      if (this.column === "provider") {
        this.providerIndex = (this.providerIndex - 1 + this.entries.length) % this.entries.length;
        this.modelIndex = 0;
      } else if (this.models.length > 0) {
        this.modelIndex = (this.modelIndex - 1 + this.models.length) % this.models.length;
      }
      return;
    }
    if (matchesKey(data, Key.down)) {
      if (this.column === "provider") {
        this.providerIndex = (this.providerIndex + 1) % this.entries.length;
        this.modelIndex = 0;
      } else if (this.models.length > 0) {
        this.modelIndex = (this.modelIndex + 1) % this.models.length;
      }
      return;
    }
    if (matchesKey(data, Key.ctrlShift("s"))) {
      if (this.selected) this.onSave(this.selected, "project");
      return;
    }
    if (matchesKey(data, Key.ctrl("s"))) {
      if (this.selected) this.onSave(this.selected, "global");
      return;
    }
    if (matchesKey(data, Key.enter) && this.selected) this.onSelect(this.selected);
  }

  /** Keep `selected` inside a viewport of `viewport` rows drawn from `length` rows. */
  private reveal(scroll: number, selected: number, length: number, viewport: number): number {
    const maxScroll = Math.max(0, length - viewport);
    const next = Math.min(Math.max(0, scroll), maxScroll);
    if (selected < next) return selected;
    if (selected >= next + viewport) return Math.min(maxScroll, selected - viewport + 1);
    return next;
  }

  /** Provider rows include section titles, so the selected entry is not at `providerIndex`. */
  private selectedProviderRow(): number {
    let entryIndex = 0;
    for (const [row, item] of this.providerRows.entries()) {
      if (!item.entry) continue;
      if (entryIndex === this.providerIndex) return row;
      entryIndex++;
    }
    return 0;
  }

  private updateViewport(): void {
    const rows = this.bodyRows;
    const providerRow = this.compact ? this.providerIndex : this.selectedProviderRow();
    this.providerScroll = this.reveal(this.providerScroll, providerRow, this.compact ? this.entries.length : this.providerRows.length, rows);
    this.modelScroll = this.reveal(this.modelScroll, this.modelIndex, this.models.length, rows);
  }

  private fit(text: string, width: number): string {
    const truncated = truncateToWidth(text, width);
    return truncated + " ".repeat(Math.max(0, width - visibleWidth(truncated)));
  }

  private item(label: string, selected: boolean, markers: string, width: number, level?: ModelThinkingLevel): string {
    const prefix = selected ? "›" : " ";
    const rowColor = selected ? "accent" : markers.includes("●") ? "success" : markers.trim().length > 0 ? "warning" : undefined;
    const paint = (segment: string): string => {
      if (rowColor === undefined) return segment;
      const colored = this.theme.fg(rowColor, segment);
      return selected ? this.theme.bold(colored) : colored;
    };
    const tag = level === undefined ? " " : ` ${this.theme.bold(this.theme.fg(this.levelColor(level), `[${level}]`))} `;
    const line = `${paint(`${prefix} ${label}`)}${tag}${paint(markers)}`;
    return selected ? this.theme.bg("selectedBg", this.fit(line, width)) : this.fit(line, width);
  }

  private levelColor(level: ModelThinkingLevel): "dim" | "muted" | "accent" | "success" | "warning" {
    if (level === "low") return "muted";
    if (level === "medium") return "accent";
    if (level === "high") return "success";
    if (level === "xhigh" || level === "max") return "warning";
    return "dim";
  }

  /** Level the model will start at, or undefined when settings define no entry for it. */
  private levelTag(model: PickerModel): ModelThinkingLevel | undefined {
    const configured = this.defaults.thinkingLevels[modelRef(model)];
    return configured === undefined ? undefined : clampThinkingLevel(model, configured);
  }

  /** Slider for the configured level: one stop per supported level, filled up to the active one. */
  private thinkingSection(model: PickerModel, configured: ModelThinkingLevel, effective: ModelThinkingLevel, width: number): string[] {
    const levels = getSupportedThinkingLevels(model);
    const track = Math.max(8, width - 3);
    const position = this.stopPosition(levels.length, levels.indexOf(effective), track);
    const bar = [
      this.theme.fg("accent", "━".repeat(position)),
      this.theme.fg("success", this.theme.bold("●")),
      this.theme.fg("dim", "─".repeat(Math.max(0, track - position - 1))),
    ].join("");
    const header = [
      this.theme.fg("muted", "THINKING"),
      this.theme.fg(this.levelColor(effective), this.theme.bold(effective)),
      ...(configured === effective ? [] : [this.theme.fg("dim", `(configured ${configured})`)]),
    ].join("  ");
    return [
      this.fit(`  ${header}`, width),
      this.fit(`  ${bar}`, width),
      this.theme.fg("dim", this.fit(`  ${this.levelTicks(levels, track)}`, width)),
      "",
    ];
  }

  private stopPosition(count: number, index: number, track: number): number {
    if (count <= 1) return 0;
    return Math.round((Math.max(0, index) * (track - 1)) / (count - 1));
  }

  /** Level names centered under their stops, skipped when the space is already taken. */
  private levelTicks(levels: ModelThinkingLevel[], track: number): string {
    const cells = Array.from({ length: track }, () => " ");
    let lastEnd = -2;
    levels.forEach((level, index) => {
      if (level.length > track) return;
      const start = Math.max(0, Math.min(track - level.length, this.stopPosition(levels.length, index, track) - Math.floor(level.length / 2)));
      if (start <= lastEnd + 1) return;
      for (let offset = 0; offset < level.length; offset++) cells[start + offset] = level.charAt(offset);
      lastEnd = start + level.length - 1;
    });
    return cells.join("");
  }

  private detail(label: string, value: string, width: number): string {
    const key = this.theme.fg("muted", label.padEnd(15));
    return this.fit(`  ${key}${value}`, width);
  }

  private details(model: PickerModel | undefined, width: number): string[] {
    if (!model) return [this.theme.fg("dim", this.fit("  No available models", width))];

    const current = this.current?.provider === model.provider && this.current.id === model.id;
    const ref = modelRef(model);
    const configured = this.defaults.thinkingLevels[ref];
    const effective = this.levelTag(model);
    const rates = model.cost;
    const capability = [model.reasoning ? "Reasoning" : "Standard", model.input.includes("image") ? "Vision" : "Text only"].join("  ·  ");
    const lines = [
      this.theme.fg("accent", this.fit(`  ${model.name}`, width)),
      this.theme.fg("dim", this.fit(`  ${model.id}`, width)),
      "",
      this.theme.fg("muted", this.fit("  CAPACITY", width)),
      this.detail("Context", `${formatTokens(model.contextWindow)} tokens`, width),
      this.detail("Max output", `${formatTokens(model.maxTokens)} tokens`, width),
      "",
      this.theme.fg("muted", this.fit("  CAPABILITIES", width)),
      this.detail("Mode", capability, width),
      this.detail("Protocol", model.api, width),
      "",
      ...(configured === undefined || effective === undefined ? [] : this.thinkingSection(model, configured, effective, width)),
      this.theme.fg("muted", this.fit("  PRICING / 1M TOKENS", width)),
      this.detail("Input", formatRate(rates.input), width),
      this.detail("Output", formatRate(rates.output), width),
      this.detail("Cache read", formatRate(rates.cacheRead), width),
      this.detail("Cache write", formatRate(rates.cacheWrite), width),
    ];
    const badges: string[] = [];
    if (current) badges.push(this.theme.fg("success", this.fit("  ● CURRENT SESSION MODEL", width)));
    if (this.defaults.global === ref) badges.push(this.theme.fg("warning", this.fit("  ◆ GLOBAL DEFAULT", width)));
    if (this.defaults.project === ref) badges.push(this.theme.fg("warning", this.fit("  ▲ PROJECT DEFAULT", width)));
    if (badges.length > 0) lines.splice(2, 0, ...badges);
    if (rates.tiers?.length) lines.push(this.theme.fg("dim", this.fit(`  ${rates.tiers.length} long-context price tier(s)`, width)));
    return lines.map((line) => line === "" ? " ".repeat(width) : line);
  }

  private compactLines(width: number): string[] {
    const rows = this.bodyRows;
    this.updateViewport();
    const model = this.selected ? modelRef(this.selected) : "No selection";
    const label = this.showDetails ? "Inspector" : this.column === "provider" ? "Providers" : "Models";
    let list: string[];
    if (this.showDetails) {
      list = this.detailViewport(width, rows);
    } else if (this.column === "provider") {
      list = this.entries.slice(this.providerScroll, this.providerScroll + rows).map((entry, offset) =>
        this.item(entry.label, offset + this.providerScroll === this.providerIndex, "", width),
      );
    } else {
      list = this.visibleModels(width, rows);
    }
    return [
      this.theme.bold(`MODEL STUDIO · ${label}`),
      model,
      ...list,
      "Tab panes · i inspect · Enter apply · Esc close",
    ].slice(0, this.terminalRows()).map(line => truncateToWidth(line, width));
  }

  private visibleModels(width: number, rows: number): string[] {
    return this.models.slice(this.modelScroll, this.modelScroll + rows).map((model, offset) => {
      const index = this.modelScroll + offset;
      return this.item(model.name, this.column === "model" && index === this.modelIndex, this.markers(model), width, this.levelTag(model));
    });
  }

  private detailViewport(width: number, rows: number): string[] {
    const details = this.details(this.selected, width);
    this.detailScroll = Math.min(this.detailScroll, Math.max(0, details.length - rows));
    return details.slice(this.detailScroll, this.detailScroll + rows);
  }

  render(width: number): string[] {
    this.compact = width < MIN_TABLE_WIDTH || this.terminalRows() < MIN_TABLE_HEIGHT;
    if (this.compact) return this.compactLines(width);
    const innerWidth = width - 2;
    const providerWidth = Math.max(16, Math.floor(innerWidth * 0.21));
    const modelWidth = Math.max(25, Math.floor(innerWidth * 0.35));
    const detailWidth = Math.max(16, innerWidth - providerWidth - modelWidth - 2);
    const divider = this.theme.fg("border", "│");
    const header = (label: string, column: "provider" | "model", columnWidth: number, count?: number) => {
      const focused = this.column === column;
      const title = `${label}${count === undefined ? "" : `  ${count}`}`;
      const content = focused ? this.theme.fg("accent", this.theme.bold(title)) : this.theme.fg("muted", title);
      return this.fit(`  ${content}`, columnWidth);
    };

    this.updateViewport();
    const rows = this.bodyRows;
    let providerIndex = 0;
    const providerLines: string[] = [];
    for (const [rowIndex, row] of this.providerRows.entries()) {
      const visible = rowIndex >= this.providerScroll && rowIndex < this.providerScroll + rows;
      if (row.title !== undefined) {
        if (visible) {
          const magpie = row.title === "Magpie";
          const foreground = magpie ? "\u001b[38;2;20;83;45m" : "\u001b[38;2;113;63;18m";
          const background = magpie ? "\u001b[48;2;217;242;223m" : "\u001b[48;2;255;242;204m";
          const label = `${foreground}\u001b[1m${row.title.toUpperCase()}\u001b[22m\u001b[39m`;
          const padding = Math.max(0, providerWidth - visibleWidth(label));
          const left = Math.floor(padding / 2);
          const centered = `${" ".repeat(left)}${label}${" ".repeat(padding - left)}`;
          providerLines.push(`${background}${centered}\u001b[49m`);
        }
        continue;
      }
      if (row.spacer) {
        if (visible) providerLines.push(" ".repeat(providerWidth));
        continue;
      }
      const entry = row.entry!;
      if (visible) {
        const current = entry.models.some((model) => model.provider === this.current?.provider && model.id === this.current.id);
        providerLines.push(this.item(entry.label, this.column === "provider" && providerIndex === this.providerIndex, current ? "●" : "", providerWidth));
      }
      providerIndex++;
    }
    const modelLines = this.visibleModels(modelWidth, rows);
    const detailLines = this.detailViewport(detailWidth, rows);
    const selectedLabel = this.selected ? `${this.selected.provider} / ${this.selected.id}` : "No selection";

    const statusLine = (glyph: string, color: "success" | "warning", label: string, value: string) =>
      `│${this.fit(` ${this.theme.fg(color, glyph)} ${this.theme.fg("muted", `${label}:`)} ${value}`, innerWidth)}│`;
    const lines = [
      this.theme.fg("border", `╭${"─".repeat(innerWidth)}╮`),
      `│${this.fit(` ${this.theme.fg("accent", this.theme.bold("MODEL STUDIO"))}  ${this.theme.fg("dim", "Choose a provider, inspect a model, apply with Enter")}`, innerWidth)}│`,
      statusLine("●", "success", "Selected", selectedLabel),
      statusLine("◆", "warning", "Global default", this.defaults.global ?? "none"),
      statusLine("▲", "warning", "Project default", this.defaults.project ?? "none"),
      this.theme.fg("border", `├${"─".repeat(providerWidth)}┬${"─".repeat(modelWidth)}┬${"─".repeat(detailWidth)}┤`),
      `│${header("PROVIDERS", "provider", providerWidth, this.entries.length)}${divider}${header("MODELS", "model", modelWidth, this.models.length)}${divider}${this.fit(`  ${this.theme.fg(this.showDetails ? "accent" : "muted", "INSPECTOR · i")}`, detailWidth)}│`,
      this.theme.fg("border", `├${"─".repeat(providerWidth)}┼${"─".repeat(modelWidth)}┼${"─".repeat(detailWidth)}┤`),
    ];

    for (let row = 0; row < rows; row++) {
      lines.push(`│${providerLines[row] ?? " ".repeat(providerWidth)}${divider}${modelLines[row] ?? " ".repeat(modelWidth)}${divider}${detailLines[row] ?? " ".repeat(detailWidth)}│`);
    }

    lines.push(this.theme.fg("border", `├${"─".repeat(innerWidth)}┤`));
    lines.push(`│${this.fit(` ${this.theme.fg("accent", "↑↓")} move   ${this.theme.fg("accent", "←→ / Tab")} switch pane   ${this.theme.fg("success", "Enter")} apply   ${this.theme.fg("muted", "Esc")} cancel`, innerWidth)}│`);
    lines.push(`│${this.fit(` ${this.theme.fg("success", "Ctrl+S")} save global default   ${this.theme.fg("warning", "Ctrl+Shift+S")} save project default`, innerWidth)}│`);
    lines.push(this.theme.fg("border", `╰${"─".repeat(innerWidth)}╯`));
    return lines.map((line) => truncateToWidth(line, width));
  }

  invalidate(): void {}
}

const settingsPath = (scope: SaveScope, cwd: string): string =>
  scope === "global" ? join(getAgentDir(), "settings.json") : join(cwd, CONFIG_DIR_NAME, "settings.json");

const savedModelRef = (settings: { defaultProvider?: string; defaultModel?: string }): string | undefined =>
  settings.defaultProvider && settings.defaultModel ? `${settings.defaultProvider}/${settings.defaultModel}` : undefined;

const throwSettingsErrors = (manager: SettingsManager): void => {
  const failure = manager.drainErrors()[0];
  if (failure) throw failure.error;
};

type LockedSettingsStorage = {
  withLock(scope: SaveScope, fn: (current: string | undefined) => string | undefined): void;
};

/** Pi keeps FileSettingsStorage off the package entry, but project writes still need its lock. */
const lockedSettingsStorage = async (cwd: string): Promise<LockedSettingsStorage> => {
  const entry = fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"));
  const moduleUrl = pathToFileURL(join(dirname(entry), "core", "settings-manager.js")).href;
  const loaded = await import(moduleUrl) as { FileSettingsStorage?: new (cwd: string, agentDir: string) => LockedSettingsStorage };
  if (!loaded.FileSettingsStorage) throw new Error("Pi settings storage is unavailable");
  return new loaded.FileSettingsStorage(cwd, getAgentDir());
};

/** Save the default model through Pi's locked settings storage. */
export const saveDefaultModel = async (cwd: string, model: PickerModel, scope: SaveScope, projectTrusted: boolean): Promise<string> => {
  const path = settingsPath(scope, cwd);
  if (scope === "project") {
    if (!projectTrusted) throw new Error("Project is not trusted; refusing to write project settings");
    (await lockedSettingsStorage(cwd)).withLock("project", (current) => {
      const settings = current ? JSON.parse(current.replace(/^\uFEFF/, "")) as Record<string, unknown> : {};
      if (typeof settings !== "object" || settings === null || Array.isArray(settings)) {
        throw new Error(`Invalid project settings in ${path}`);
      }
      settings.defaultProvider = model.provider;
      settings.defaultModel = model.id;
      return `${JSON.stringify(settings, null, 2)}\n`;
    });
    return path;
  }
  const manager = SettingsManager.create(cwd, getAgentDir(), { projectTrusted });
  throwSettingsErrors(manager);
  manager.setDefaultModelAndProvider(model.provider, model.id);
  await manager.flush();
  throwSettingsErrors(manager);
  return path;
};

/** Read the configured default models and per-model thinking levels for display. */
export const loadSavedDefaults = async (cwd: string, projectTrusted: boolean): Promise<SavedDefaults> => {
  const manager = SettingsManager.create(cwd, getAgentDir(), { projectTrusted });
  throwSettingsErrors(manager);
  const global = manager.getGlobalSettings();
  const project = projectTrusted ? manager.getProjectSettings() : {};
  return {
    global: savedModelRef(global),
    project: savedModelRef(project),
    thinkingLevels: { ...(global.modelThinkingLevels ?? {}), ...(project.modelThinkingLevels ?? {}) },
  };
};

export default function (pi: ExtensionAPI) {
  const openPicker = async (ctx: ExtensionContext) => {
    const models = ctx.modelRegistry.getAvailable()
      .slice()
      .sort((a, b) => a.provider.localeCompare(b.provider) || a.id.localeCompare(b.id));
    const byProvider = new Map<string, PickerModel[]>();
    for (const model of models) {
      const group = byProvider.get(model.provider) ?? [];
      group.push(model);
      byProvider.set(model.provider, group);
    }
    const providers = [...byProvider.keys()];
    if (providers.length === 0) {
      ctx.ui.notify("No authenticated models are available.", "warning");
      return;
    }

    const defaults = await loadSavedDefaults(ctx.cwd, ctx.isProjectTrusted());
    const result = await ctx.ui.custom<PickerResult | null>((tui, theme, _keybindings, done) => {
      const picker = new ModelPicker(
        byProvider,
        providers,
        ctx.model,
        defaults,
        () => tui.terminal.rows,
        theme as PickerTheme,
        (model) => done({ model }),
        (model, scope) => done({ model, persist: scope }),
        () => done(null),
      );
      return {
        render: (width) => picker.render(width),
        invalidate: () => picker.invalidate(),
        handleInput: (data) => {
          picker.handleInput(data);
          tui.requestRender();
        },
      };
    });

    if (!result) return;
    const { model, persist } = result;
    if (!(await pi.setModel(model))) {
      ctx.ui.notify(`Could not select ${model.provider}/${model.id}: authentication is unavailable.`, "warning");
      return;
    }
    if (!persist) {
      ctx.ui.notify(`Model set to ${model.provider}/${model.id}`, "info");
      return;
    }
    if (persist === "project" && !ctx.isProjectTrusted()) {
      ctx.ui.notify("Model set, but this project is not trusted, so no project default was saved.", "warning");
      return;
    }
    await saveDefaultModel(ctx.cwd, model, persist, ctx.isProjectTrusted());
    ctx.ui.notify(persist === "global" ? `Default model: ${modelRef(model)}` : `Project default model: ${modelRef(model)}`, "info");
  };

  pi.registerCommand("model-ui", {
    description: "Select a model with provider, model, and metadata panes",
    handler: async (_args, ctx) => openPicker(ctx),
  });

  pi.registerShortcut("ctrl+shift+m", {
    description: "Open the model picker UI",
    handler: async (ctx) => openPicker(ctx),
  });
}
