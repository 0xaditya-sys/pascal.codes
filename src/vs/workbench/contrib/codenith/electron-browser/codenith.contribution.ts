/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import './codenith.css';
import { workbenchColors } from './workbenchPalette.js';
import { autorun } from '../../../../base/common/observable.js';
import { ISCMService, ISCMRepository } from '../../scm/common/scm.js';
import { mainWindow } from '../../../../base/browser/window.js';
import * as dom from '../../../../base/browser/dom.js';
import { RunOnceScheduler } from '../../../../base/common/async.js';
import { IClipboardService } from '../../../../platform/clipboard/common/clipboardService.js';
import { webHandoff } from '../../../../platform/codenith/common/webHandoff.js';
import { ITerminalService } from '../../terminal/browser/terminal.js';
import { IPathService } from '../../../services/path/common/pathService.js';
import { parse, ParseError } from '../../../../base/common/json.js';
import { IWorkbenchThemeService } from '../../../services/themes/common/workbenchThemeService.js';
import { accentColors, Appearance, editorPreferences, lightAppearance, normalizeAppearance } from '../../../../platform/codenith/common/preferences.js';
import { ConfigurationTarget, IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { CancellationTokenSource } from '../../../../base/common/cancellation.js';
import { Codicon } from '../../../../base/common/codicons.js';
import { decodeBase64, VSBuffer } from '../../../../base/common/buffer.js';
import { goalScore } from '../../../../platform/codenith/common/checkGoals.js';
import { byRelevance, Destination, destinations, Rename, RenameTracker } from '../../../../platform/codenith/common/nextEdit.js';
import { ContextKeyExpr, IContextKeyService } from '../../../../platform/contextkey/common/contextkey.js';
import { KeyCode, KeyMod } from '../../../../base/common/keyCodes.js';
import { Disposable, IDisposable, MutableDisposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { FileAccess } from '../../../../base/common/network.js';
import { basename, relativePath } from '../../../../base/common/resources.js';
import { URI } from '../../../../base/common/uri.js';
import { generateUuid } from '../../../../base/common/uuid.js';
import { IChannel } from '../../../../base/parts/ipc/common/ipc.js';
import { getCodeEditor } from '../../../../editor/browser/editorBrowser.js';
import { IBulkEditService, ResourceFileEdit, ResourceTextEdit } from '../../../../editor/browser/services/bulkEditService.js';
import { EditorContextKeys } from '../../../../editor/common/editorContextKeys.js';
import { Range } from '../../../../editor/common/core/range.js';
import { ILanguageFeaturesService } from '../../../../editor/common/services/languageFeatures.js';
import { ITextModel } from '../../../../editor/common/model.js';
import { ITextModelService } from '../../../../editor/common/services/resolverService.js';
import { IModelService } from '../../../../editor/common/services/model.js';
import { localize2 } from '../../../../nls.js';
import { MenuId, MenuRegistry } from '../../../../platform/actions/common/actions.js';
import { AgentMode, AgentProgress, AgentRequest, AgentTool, allowed, ToolCall, Assignment, canRestore, canRunChecks, CheckResult, checks, codenithChannel, ContextItem, Edit, lineStats, Model, ModelOptions, Session, Turn, validRequestLimit } from '../../../../platform/codenith/common/codenith.js';
import { EditReview, mergeProposal, nextPending, replacementRange, reviewRanges, reviewStops, undoCandidate } from '../../../../platform/codenith/common/review.js';
import { Budget, BudgetChange, dollars, micros, sameRate, Tariff } from '../../../../platform/codenith/common/budget.js';
import { chatEndpoint, modelOptions, providers, withCredentials } from '../../../../platform/codenith/common/providers.js';
import { PreviewAction, PreviewCapture, previewPng, previewSizes } from '../../../../platform/codenith/common/preview.js';
import { CloudPoint, ReviewVote, SharedThread, restoredTurns, syncDirection, threadSnapshot, validateShared } from '../../../../platform/codenith/common/threadSync.js';
import { cloudActions, cloudArgs, installs, validBranch, validRepository, validSecret } from '../../../../platform/codenith/common/cloudEnvironment.js';
import { SshProject, SshReview, SshSync, sshArgs, validDirectory, validHost } from '../../../../platform/codenith/common/sshProject.js';
import { runApplyHook } from '../../../../platform/codenith/common/applyHook.js';
import { checkImage } from '../../../../platform/codenith/common/checkImage.js';
import { FollowUps } from '../../../../platform/codenith/common/followUps.js';
import { chatMatches, chatMarkdown, chatTitle, forkChat } from '../../../../platform/codenith/common/chatActions.js';
import { checkpointBranch, loadSessions, saveSessions } from '../../../../platform/codenith/common/sessionHistory.js';
import { t } from '../../../../platform/codenith/common/labels.js';
import { ICommandService, CommandsRegistry } from '../../../../platform/commands/common/commands.js';
import { Extensions as ConfigurationExtensions, IConfigurationDefaults, IConfigurationRegistry } from '../../../../platform/configuration/common/configurationRegistry.js';
import { IDialogService } from '../../../../platform/dialogs/common/dialogs.js';
import { IFileService } from '../../../../platform/files/common/files.js';
import { SyncDescriptor } from '../../../../platform/instantiation/common/descriptors.js';
import { IMainProcessService } from '../../../../platform/ipc/common/mainProcessService.js';
import { KeybindingsRegistry, KeybindingWeight } from '../../../../platform/keybinding/common/keybindingsRegistry.js';
import { IMarkerService, MarkerSeverity } from '../../../../platform/markers/common/markers.js';
import { INotificationService, Severity } from '../../../../platform/notification/common/notification.js';
import { IOpenerService } from '../../../../platform/opener/common/opener.js';
import { IQuickInputService } from '../../../../platform/quickinput/common/quickInput.js';
import { loadLibrary, permittedTools, PluginCommand, readPlugin, Skill, SkillPlugin } from '../../../../platform/codenith/common/skills.js';
import { reviewTool, toolArguments } from '../../../../platform/codenith/common/toolContext.js';
import { McpCommandIds } from '../../mcp/common/mcpCommandIds.js';
import { IMcpServer, IMcpService, IMcpTool, McpConnectionState, McpServerCacheState } from '../../mcp/common/mcpTypes.js';
import { Registry } from '../../../../platform/registry/common/platform.js';
import { ISecretStorageService } from '../../../../platform/secrets/common/secrets.js';
import { IStorageService, StorageScope, StorageTarget } from '../../../../platform/storage/common/storage.js';
import { IWorkspacesService, isRecentFolder } from '../../../../platform/workspaces/common/workspaces.js';
import { IHostService } from '../../../services/host/browser/host.js';
import { IKeybindingService } from '../../../../platform/keybinding/common/keybinding.js';
import { IWorkspaceContextService } from '../../../../platform/workspace/common/workspace.js';
import { IWorkspaceTrustManagementService } from '../../../../platform/workspace/common/workspaceTrust.js';
import { ViewPane } from '../../../browser/parts/views/viewPane.js';
import { ViewPaneContainer } from '../../../browser/parts/views/viewPaneContainer.js';
import { getWorkbenchContribution, IWorkbenchContribution, registerWorkbenchContribution2, WorkbenchPhase } from '../../../common/contributions.js';
import { Extensions, IViewContainersRegistry, IViewsRegistry, ViewContainerLocation } from '../../../common/views.js';
import { IEditorService } from '../../../services/editor/common/editorService.js';
import { IWorkbenchLayoutService, Parts } from '../../../services/layout/browser/layoutService.js';
import { ITextFileService } from '../../../services/textfile/common/textfiles.js';
import { IViewsService } from '../../../services/views/common/viewsService.js';
import { IWebviewElement, IWebviewService } from '../../webview/browser/webview.js';

// Codenith supplies the desktop AI surface. Users can still opt into upstream chat in settings.
Registry.as<IConfigurationRegistry>(ConfigurationExtensions.Configuration).registerDefaultConfigurations([{
	overrides: { 'chat.disableAIFeatures': true, 'chat.commandCenter.enabled': false, 'workbench.startupEditor': 'none',
		'window.restoreWindows': 'none', 'window.menuBarVisibility': 'visible', 'workbench.activityBar.location': 'top',
		'workbench.editor.empty.hint': 'hidden', 'workbench.layoutControl.enabled': true, 'window.commandCenter': true,
		'editor.fontSize': 14, 'editor.lineHeight': 1.55, 'editor.minimap.enabled': false,
		'workbench.tree.indent': 14, 'workbench.editor.tabSizing': 'shrink',
		'workbench.colorCustomizations': {
			'[Default Dark Modern]': workbenchColors(false),
			'[Default Light Modern]': workbenchColors(true)
		},
		'editor.tokenColorCustomizations': {
			'[Default Dark Modern]': {
				textMateRules: [
					{ scope: ['keyword.control', 'storage.type', 'storage.modifier'], settings: { foreground: '#ff9580', fontStyle: 'italic' } },
					{ scope: ['entity.name.function', 'support.function'], settings: { foreground: '#efa36a' } },
					{ scope: ['string', 'string.quoted'], settings: { foreground: '#a99cff' } },
					{ scope: ['constant.numeric', 'constant.language'], settings: { foreground: '#ed9dae' } },
					{ scope: ['comment'], settings: { foreground: '#89958b' } }
				]
			}
		} }
}]);

const assistantId = 'workbench.view.codenith';
const agentId = 'workbench.contrib.codenith';
const modeKey = 'codenith.lastMode';
const scheme = 'codenith-review';
const threadKey = 'codenith.threads.v2';
const historyKey = 'codenith.sessions.v3';
const autoKey = 'codenith.inlineAutomatic';
const limitKey = 'codenith.modelRequestLimit';
const modelKey = 'codenith.model';
const local = (): Model => ({ provider: 'local', name: t("Local Tools") });
interface LiveTool extends AgentTool {
	host: IMcpServer;
	tool: IMcpTool;
	current: () => boolean;
}
KeybindingsRegistry.registerKeybindingRule({
	id: 'codenith.predictEdit', primary: KeyCode.Tab, weight: KeybindingWeight.WorkbenchContrib + 10,
	when: ContextKeyExpr.and(EditorContextKeys.editorTextFocus, ContextKeyExpr.has('codenith.nextVisible'),
		ContextKeyExpr.not('inlineSuggestionVisible'), ContextKeyExpr.not('suggestWidgetVisible'),
		ContextKeyExpr.not('inSnippetMode'), ContextKeyExpr.not('editorTabMovesFocus'))
});
const appearanceKey = 'codenith.appearance.v1';
interface Request {
	appearance?: Appearance;
	png?: string;
	key?: string;
	researchOnly?: boolean;
	assignments?: Assignment[];
	preview?: PreviewAction;
	type: string;
	id?: string;
	prompt?: string;
	mode?: AgentMode;
	command?: string;
	path?: string;
	kind?: ContextItem['kind'];
	symbol?: string;
	line?: number;
	index?: number;
	hunk?: number;
	chosen?: boolean;
	version?: number;
}

/** A movable workbench view with its own dimensions and the same thread as Agent. */
for (const [id, key] of [
	['editor.action.inlineSuggest.acceptNextLine', KeyCode.DownArrow],
	['editor.action.inlineSuggest.acceptNextWord', KeyCode.RightArrow]
] as const) {
	KeybindingsRegistry.registerKeybindingRule({
		id, primary: KeyMod.Alt | KeyMod.Shift | key, weight: KeybindingWeight.WorkbenchContrib + 20,
		when: ContextKeyExpr.and(EditorContextKeys.editorTextFocus, ContextKeyExpr.has('inlineSuggestionVisible'))
	});
}

class AssistantPane extends ViewPane {
	protected override renderBody(parent: HTMLElement): void {
		super.renderBody(parent);
		parent.classList.add('codenith-assistant');
		// Detaching a pane tears down its iframe. Create the webview only once
		// the dock is attached, and restore its state from the workbench on return.
		const dock = this._register(new MutableDisposable<IDisposable>());
		const update = () => {
			if (!this.isBodyVisible() || !parent.isConnected) {
				dock.clear();
			} else if (!dock.value && parent.clientWidth && parent.clientHeight) {
				dock.value = getWorkbenchContribution<CodenithWorkbench>(agentId).mount(parent, true);
			}
		};
		this._register(this.onDidChangeBodyVisibility(update));
		const size = new ResizeObserver(update);
		size.observe(parent);
		this._register(toDisposable(() => size.disconnect()));
	}
}

const viewTitle = localize2('codenith.ai', "Codenith AI");
const container = Registry.as<IViewContainersRegistry>(Extensions.ViewContainersRegistry).registerViewContainer({
	id: assistantId, title: viewTitle, icon: Codicon.sparkle, order: 0,
	ctorDescriptor: new SyncDescriptor(ViewPaneContainer, [assistantId, { mergeViewWithContainerWhenSingleView: true }]),
	storageId: assistantId, hideIfEmpty: true
}, ViewContainerLocation.AuxiliaryBar);
Registry.as<IViewsRegistry>(Extensions.ViewsRegistry).registerViews([{
	id: assistantId + '.chat', name: viewTitle, canMoveView: true, canToggleVisibility: false,
	ctorDescriptor: new SyncDescriptor(AssistantPane)
}], container);

for (const [name, label, keybinding, editor] of [
	['toggle', t("Switch Between Agent and Editor"), KeyMod.CtrlCmd | KeyMod.Alt | KeyCode.KeyA, false],
	['focusChat', t("Focus Chat"), KeyMod.CtrlCmd | KeyCode.KeyI, false],
	['chatHistory', t("Search Chat History"), KeyMod.CtrlCmd | KeyMod.Alt | KeyCode.KeyH, false],
	['forkChat', t("Fork Chat"), 0, false],
	['renameChat', t("Rename Chat"), 0, false],
	['exportChat', t("Export Chat as Markdown"), 0, false],
	['copyChat', t("Copy Chat as Markdown"), 0, false],
	['newThread', t("New Thread"), 0, false],
	['editorChat', t("New Chat"), KeyMod.CtrlCmd | KeyMod.Shift | KeyCode.KeyL, false],
	['browser', t("Open Browser"), KeyMod.CtrlCmd | KeyMod.Alt | KeyCode.KeyB, false],
	['updates', t("Check for Updates"), 0, false],
	['ssh', t("SSH Projects"), 0, false],
	['threadSync', t("Thread Sync"), 0, false],
	['runCloudAgent', t("Run Autonomous Cloud Agent"), 0, false],
	['environments', t("Cloud Environments"), 0, false],
	['cloudAccount', t("Manage GitHub Account"), 0, false],
	['openCloud', t("Open Cloud Workspace"), 0, false],
	['webHandoff', t("Copy for Web"), 0, false],
	['ask', t("Ask About Selection"), KeyMod.CtrlCmd | KeyCode.KeyL, true],
	['edit', t("Edit Selection with AI"), KeyMod.CtrlCmd | KeyMod.Alt | KeyCode.KeyK, true],
	['comparePatches', t("Compare Two Implementations"), 0, false],
	['specialists', t("Run Specialist Agents"), 0, false],
	['implementPlan', t("Edit and Implement Latest Plan"), 0, false],
	['resumeTask', t("Continue Interrupted Task"), 0, false],
	['restoreBatch', t("Restore Last Change Set"), 0, false],
	['debugLoop', t("Reproduce, Repair and Verify"), 0, false],
	['runGoal', t("Find a Project Check by Goal"), KeyMod.CtrlCmd | KeyMod.Alt | KeyCode.KeyJ, false],
	['personalRules', t("Edit Personal Coding Instructions"), 0, false],
	['predictEdit', t("Jump to Predicted Edit"), KeyMod.Alt | KeyCode.BracketRight, true],
	['nextEdit', t("Review Next Pending Edit"), KeyMod.CtrlCmd | KeyMod.Alt | KeyCode.BracketRight, false],
	['previousEdit', t("Review Previous Pending Edit"), KeyMod.CtrlCmd | KeyMod.Alt | KeyCode.BracketLeft, false],
	['nextChange', t("Next Proposed Change"), KeyMod.CtrlCmd | KeyMod.Alt | KeyMod.Shift | KeyCode.BracketRight, false],
	['previousChange', t("Previous Proposed Change"), KeyMod.CtrlCmd | KeyMod.Alt | KeyMod.Shift | KeyCode.BracketLeft, false],
	['editDiagnostic', t("Edit a Diagnostic"), 0, true],
	['editFiles', t("Edit Selected Files"), 0, true],
	['undoEdit', t("Undo Reviewed Edit"), 0, false],
	['configure', t("Configure AI Provider"), 0, false],
	['complete', t("Request Inline Completion"), KeyMod.Alt | KeyCode.Backslash, true]
] as const) {
	const id = 'codenith.' + name;
	CommandsRegistry.registerCommand(id, () => getWorkbenchContribution<CodenithWorkbench>(agentId).run(name));
	const command = { id, title: label, category: 'Codenith' };
	MenuRegistry.appendMenuItem(MenuId.CommandPalette, { command });
	if (editor && name !== 'complete') {
		MenuRegistry.appendMenuItem(MenuId.EditorContext, { command, group: '1_modification', order: 1 });
	}
	if (keybinding) {
		KeybindingsRegistry.registerKeybindingRule({ id, primary: keybinding, weight: KeybindingWeight.WorkbenchContrib + 20, when: editor ? EditorContextKeys.editorTextFocus : undefined });
	}
}

/** Desktop-owned controller. Lives for the window lifetime, independently of the extension host. */
class CodenithWorkbench extends Disposable implements IWorkbenchContribution {
	private previewSequence = 0;
	private speech?: { sender: IWebviewElement; source: CancellationTokenSource; key: string };
	private readonly beside: Session[] = [];
	private readonly newDrafts = new Map<string, string>();
	private readonly channel: IChannel;
	private readonly surfaces = new Set<IWebviewElement>();
	private readonly extra = new Map<string, ContextItem>();
	private skill?: Skill;
	private automaticTools = false;
	private toolRequest?: CancellationTokenSource;
	private readonly proposals = new WeakMap<Edit, EditReview>();
	private readonly recovered = new WeakMap<Edit, 'checking' | 'changed' | 'unavailable' | 'ready'>();
	private lastReviewed: Edit | undefined;
	private reviewIndex = 0;
	private readonly reviews = new Map<string, string>();
	private coding = false;
	private previousBars?: { auxiliary: boolean; sidebar: boolean };
	private readonly overlay = dom.$('.codenith-agent-workspace');
	private readonly switcher = dom.$('.codenith-modes');
	private readonly files = new Set<string>();
	private readonly threads: Session[];
	private current?: Session;
	private readonly delegates = new Map<Session, CancellationTokenSource>();
	private running?: Session;
	private controller?: CancellationTokenSource;
	private readonly followUps = new FollowUps();
	private activeAgentId: string | undefined;
	private model: Model;
	private maxCalls = 12;
	private root: string;
	private selection?: { path: string; text: string; document: ITextModel; version: number };
	private mode: AgentMode = 'agent';
	private symbolLookup?: CancellationTokenSource;
	private rename?: { doc: ITextModel; version: number; change: Rename };
	private prediction?: { doc: ITextModel; version: number; target: Destination; change: Rename };
	private readonly nextHint = this._register(new MutableDisposable<IDisposable>());
	private completion?: CancellationTokenSource;
	private applying = false;
	private sync?: { root: string; controller: CancellationTokenSource; additions: boolean; status: string; conflicts: string[] };
	private readonly syncTimer = this._register(new RunOnceScheduler(() => void this.syncFiles(), 15000));
	private agent?: IWebviewElement;
	private sidebar?: IWebviewElement;
	private inlineRequested = false;
	private automatic = false;
	private autoRoutes?: Model[];
	private strategy?: Model['strategy'];
	private tabName?: string;
	private template?: Promise<string>;
	private paletteDefaults?: IConfigurationDefaults;
	private paletteKey = '';
	private repository?: ISCMRepository;
	private readonly watchBranch = this._register(new MutableDisposable<IDisposable>());
	private readonly refreshBranch = this._register(new RunOnceScheduler(() => this.publish(), 50));

	constructor(
		@IContextKeyService contextKeys: IContextKeyService,
		@IMainProcessService main: IMainProcessService,
		@IWorkbenchLayoutService private readonly layout: IWorkbenchLayoutService,
		@IHostService private readonly host: IHostService,
		@IWorkspacesService private readonly recents: IWorkspacesService,
		@IKeybindingService private readonly keys: IKeybindingService,
		@IWorkspaceContextService private readonly workspace: IWorkspaceContextService,
		@IWorkspaceTrustManagementService private readonly trust: IWorkspaceTrustManagementService,
		@IEditorService private readonly editors: IEditorService,
		@IViewsService private readonly views: IViewsService,
		@IWebviewService private readonly webviews: IWebviewService,
		@IClipboardService private readonly clipboard: IClipboardService,
		@ITerminalService private readonly terminals: ITerminalService,
		@IPathService private readonly paths: IPathService,
		@IFileService private readonly fileService: IFileService,
		@ITextFileService private readonly textFiles: ITextFileService,
		@ITextModelService private readonly textModels: ITextModelService,
		@IModelService private readonly models: IModelService,
		@IBulkEditService private readonly bulkEdits: IBulkEditService,
		@IStorageService private readonly storage: IStorageService,
		@ISecretStorageService private readonly secrets: ISecretStorageService,
		@IOpenerService private readonly opener: IOpenerService,
		@IQuickInputService private readonly quick: IQuickInputService,
		@IDialogService private readonly dialogs: IDialogService,
		@IMarkerService private readonly markers: IMarkerService,
		@INotificationService private readonly notifications: INotificationService,
		@IWorkbenchThemeService private readonly themes: IWorkbenchThemeService,
		@IConfigurationService private readonly configuration: IConfigurationService,
		@ICommandService private readonly commands: ICommandService,
		@ISCMService private readonly scm: ISCMService,
		@IMcpService private readonly mcp: IMcpService,
		@ILanguageFeaturesService languages: ILanguageFeaturesService
	) {
		super();
		this.channel = main.getChannel(codenithChannel);
		const saved = storage.get(historyKey, StorageScope.WORKSPACE) ?? storage.get(threadKey, StorageScope.WORKSPACE);
		const history = loadSessions(saved, this.roots.map(folder => folder.uri.fsPath), this.proposals);
		this.root = history.root;
		this.threads = history.threads;
		this.mode = history.mode;
		this.current = history.current;
		for (const session of this.threads) {
			for (const turn of session.turns) {
				for (const edit of turn.edits) { this.recovered.set(edit, 'checking'); }
			}
		}
		const limit = storage.getNumber(limitKey, StorageScope.WORKSPACE, 12);
		if (validRequestLimit(limit)) { this.maxCalls = limit; }
		this.model = storage.getObject<Model>(modelKey, StorageScope.PROFILE, local());
		this.tabName = storage.get(this.tabKey(), StorageScope.WORKSPACE);
		this.automatic = storage.get(autoKey, StorageScope.WORKSPACE) === JSON.stringify(this.tabModel());
		this._register(this.textModels.registerTextModelContentProvider(scheme, {
			provideTextContent: async uri => {
				const text = this.reviews.get(uri.toString());
				if (text === undefined) { return null; }
				const model = this.models.createModel(text, null, uri);
				model.onWillDispose(() => this.reviews.delete(uri.toString()));
				return model;
			}
		}));
		this._register(toDisposable(() => this.stopSync()));
		this._register(toDisposable(() => this.stopCloud()));
		const visible = contextKeys.createKey<boolean>('codenith.nextVisible', false);
		const tracker = this._register(new MutableDisposable<IDisposable>());
		const track = () => {
			this.nextHint.clear();
			this.rename = undefined;
			this.prediction = undefined;
			tracker.clear();
			const active = this.activeFile();
			if (!active || !this.trust.isWorkspaceTrusted()) { return; }
			const { editor, doc } = active;
			const renames = new RenameTracker();
			let previous = doc.getValueLength() <= 262144 ? doc.getValue() : '';
			const listener = doc.onDidChangeContent(event => {
				this.nextHint.clear();
				this.prediction = undefined;
				this.rename = undefined;
				if (doc.getValueLength() > 262144) { previous = ''; renames.clear(); return; }
				const edit = event.changes[0];
				const now = doc.getValue(), old = previous;
				previous = now;
				if (!old || event.isUndoing || event.isRedoing || event.isFlush || event.changes.length !== 1 ||
					edit.range.startLineNumber !== edit.range.endLineNumber || /[\r\n]/.test(edit.text)) { renames.clear(); return; }
				const line = edit.range.startLineNumber;
				const start = old.lastIndexOf('\n', edit.rangeOffset - 1) + 1;
				const before = old.slice(start, start + 2001).split(/\r?\n/, 1)[0];
				const change = renames.update(line, before, doc.getLineContent(line), Date.now());
				if (!change) { return; }
				if (change.from === change.to) { return; }
				const record = this.rename = { doc, version: doc.getVersionId(), change };
				if (!this.automatic || !before.includes(change.from + '(')) { return; }
				const timer = mainWindow.setTimeout(() => {
					if (record !== this.rename || !this.automatic || editor.getModel() !== doc || !editor.getSelection()?.isEmpty()) { return; }
					const pos = editor.getPosition();
					if (!pos || pos.lineNumber !== line) { return; }
					const hint = editor.createDecorationsCollection([{ range: Range.fromPositions(doc.getPositionAt(doc.getOffsetAt(pos) + doc.getLineMaxColumn(line) - pos.column)),
						options: { description: 'codenith-next', after: { content: '  Tab → ' + change.from + ' → ' + change.to, inlineClassName: 'ghost-text-decoration' } } }]);
					visible.set(true);
					const moved = editor.onDidChangeCursorSelection(() => this.nextHint.clear());
					const expiry = mainWindow.setTimeout(() => this.nextHint.clear(), 5000);
					this.nextHint.value = toDisposable(() => { mainWindow.clearTimeout(expiry); moved.dispose(); hint.clear(); visible.reset(); });
				}, 500);
				this.nextHint.value = toDisposable(() => mainWindow.clearTimeout(timer));
			});
			tracker.value = listener;
		};
		track();
		this._register(this.editors.onDidActiveEditorChange(track));
		this._register(this.trust.onDidChangeTrust(track));
		this._register(this.workspace.onDidChangeWorkspaceFolders(track));
		this._register(this.workspace.onDidChangeWorkspaceFolders(() => {
			this.followUps.pause();
			this.beside.length = 0;
			this.automaticTools = false;
			this.toolRequest?.cancel();
			if (this.running && !this.roots.some(folder => folder.uri.fsPath === this.running?.root)) { this.controller?.cancel(); }
			for (const [session, controller] of this.delegates) {
				if (!this.roots.some(folder => folder.uri.fsPath === session.root)) { controller.cancel(); }
			}
			if (!this.roots.some(folder => folder.uri.fsPath === this.root)) {
				this.controller?.cancel();
				this.root = this.roots[0]?.uri.fsPath ?? '';
				this.select();
			}
			this.publish();
		}));
		this._register(this.trust.onDidChangeTrust(trusted => {
			if (!trusted) {
				this.followUps.pause();
				this.beside.length = 0;
				this.newDrafts.clear();
				this.stopSync();
				this.automaticTools = false;
				this.skill = undefined;
				this.toolRequest?.cancel();
				for (const controller of this.delegates.values()) { controller.cancel(); }
				this.closePreview();
				this.controller?.cancel();
				this.completion?.cancel();
			} else { void this.validateRecovery(); }
			this.publish();
		}));
		this._register(this.scm.onDidAddRepository(() => this.refreshBranch.schedule()));
		this._register(this.scm.onDidRemoveRepository(() => this.refreshBranch.schedule()));
		this._register(this.storage.onDidChangeValue(StorageScope.PROFILE, appearanceKey, this._store)(() => this.publish()));
		this._register(this.themes.onDidColorThemeChange(() => this.publish()));
		this._register(this.editors.onDidActiveEditorChange(() => {
			this.completion?.cancel();
			const path = this.trust.isWorkspaceTrusted() ? this.activeFile()?.path : undefined;
			this.surfaces.forEach(panel => void panel.postMessage({ type: 'activeFile', path }));
		}));
		this._register(languages.inlineCompletionsProvider.register({ scheme: 'file' }, {
			displayName: 'Codenith', debounceDelayMs: 160,
			provideInlineCompletions: async (doc, position, _context, token) => {
				const predicted = this.prediction;
				if (predicted?.doc === doc && predicted.version === doc.getVersionId() && this.trust.isWorkspaceTrusted()) {
					const { target, change } = predicted;
					if (target.line === position.lineNumber && target.column === position.column && doc.getLineContent(target.line) === target.original) {
						return { items: [{ insertText: change.to, range: new Range(target.line, target.column, target.line, target.column + change.from.length), isInlineEdit: true }] };
					}
				}
				if ((!this.inlineRequested && !this.automatic) || (!this.overlay.hidden && !this.coding) || !this.trust.isWorkspaceTrusted() || this.model.provider === 'local') { return; }
				const folder = this.workspace.getWorkspaceFolder(doc.uri);
				const path = folder && relativePath(folder.uri, doc.uri);
				if (!path || !allowed(path) || !folder) { return; }
				const editor = getCodeEditor(this.editors.activeTextEditorControl);
				if (!editor || token.isCancellationRequested || doc.getValueLength() > 262144 || doc !== editor.getModel()) { return; }
				const atCursor = () => editor.getPosition()?.equals(position) && editor.getSelection()?.isEmpty();
				if (!atCursor()) { return; }
				this.completion?.cancel();
				const source = this.completion = new CancellationTokenSource(token);
				const changes = doc.onDidChangeContent(() => source.cancel());
				const cursor = editor.onDidChangeCursorSelection(() => {
					if (!atCursor()) { source.cancel(); }
				});
				const version = doc.getVersionId();
				const model = this.model;
				const offset = doc.getOffsetAt(position);
				const text = doc.getValue();
				try {
					const fast = !!this.tabName;
					const credentials = await this.resolveModel(this.tabModel());
					if (source.token.isCancellationRequested || doc.isDisposed() || !atCursor() || model !== this.model || !this.trust.isWorkspaceTrusted() || version !== doc.getVersionId()) { return; }
					const suggestion = await this.channel.call<string | { insert: string; replace: string; prefix?: string; statement?: string; importName?: string }>('inline', {
						model: credentials, fast, root: folder.uri.fsPath, path,
						recentRename: !fast && this.rename?.doc === doc ? this.rename.change : undefined,
						diagnostics: fast ? undefined : this.markers.read({ resource: doc.uri, severities: MarkerSeverity.Error }).filter(m => Math.abs(m.startLineNumber - position.lineNumber) < 4).slice(0, 3).map(m => m.message.slice(0, 160)),
						before: text.slice(Math.max(0, offset - (fast ? 1800 : 4500)), offset), after: text.slice(offset, offset + (fast ? 500 : 1600))
					}, source.token);
					if (suggestion && !source.token.isCancellationRequested && !doc.isDisposed() && version === doc.getVersionId() &&
						(this.overlay.hidden || this.coding) && this.trust.isWorkspaceTrusted() && this.model === model && editor === getCodeEditor(this.editors.activeTextEditorControl) && doc === editor.getModel() && atCursor()) {
						if (typeof suggestion === 'string') {
							return { items: [{ insertText: suggestion, range: Range.fromPositions(position) }] };
						}
						const prefix = suggestion.prefix ?? '';
						const start = doc.getPositionAt(offset - prefix.length);
						const range = Range.fromPositions(start, doc.getPositionAt(offset + suggestion.replace.length));
						if (doc.getValueInRange(range) === prefix + suggestion.replace) {
							let line = 1;
							while (line <= doc.getLineCount() && /^(?:#!|['"]use (?:strict|client|server)['"];?)/.test(doc.getLineContent(line))) { line++; }
							const additionalTextEdits = suggestion.statement && suggestion.importName && !text.split(/[^\w$]+/).includes(suggestion.importName)
								&& line <= start.lineNumber && (line < start.lineNumber || start.column > 1)
								? [{ range: new Range(line, 1, line, 1), text: suggestion.statement + doc.getEOL() }] : undefined;
							return { items: [{ insertText: suggestion.insert, range, isInlineEdit: !!prefix || !!suggestion.replace, additionalTextEdits }] };
						}
					}
				} catch (error) {
					if (!source.token.isCancellationRequested) { this.warn(error.message); }
				} finally {
					if (this.completion === source) { this.completion = undefined; }
					cursor.dispose();
					changes.dispose();
					source.dispose();
				}
				return undefined;
			},
			disposeInlineCompletions: () => { }
		}));
	}

	private get roots() {
		return this.workspace.getWorkspace().folders.filter(folder => folder.uri.scheme === 'file');
	}

	private readonly launcher = dom.$('section.codenith-launcher');
	private readonly shortcuts = dom.$('section.codenith-shortcuts');
	private pendingBrowser = false;
	private pendingSettings = false;
	private readyDock?: IWebviewElement;
	private pendingDockAction?: 'focus' | 'history';

	private focusChat(action: 'focus' | 'history'): void {
		if (action === 'history' && !this.overlay.hidden) {
			void this.agent?.postMessage({ type: action });
			return;
		}
		this.pendingDockAction = action;
		this.switchMode(false);
		if (this.sidebar && this.readyDock === this.sidebar && this.pendingDockAction) {
			this.pendingDockAction = undefined;
			this.sidebar.focus();
			void this.sidebar.postMessage({ type: action });
		}
	}

	private async chatAction(action: string, id?: string, index?: number): Promise<void> {
		this.checkWorkspace();
		const session = this.current;
		if (!session || session.id !== id || session.root !== this.root || !session.turns.length) {
			this.notifications.info(t("Open a chat first."));
			return;
		}
		if (this.running === session || this.delegates.has(session) || this.applying) {
			this.warn(t("Wait for the current request or stop it first."));
			return;
		}
		switch (action) {
			case 'forkChat': {
				const copy = forkChat(session, index ?? session.turns.length - 1, generateUuid(), Date.now());
				if (!copy) { return; }
				this.threads.unshift(copy);
				this.select(copy);
				break;
			}
			case 'renameChat': {
				const name = await this.quick.input({ title: t("Rename Chat"), value: session.title,
					validateInput: async value => chatTitle(value) && value.trim().length <= 100 ? undefined : t("Enter a name up to 100 characters.") });
				if (!name || this.current !== session || !this.trust.isWorkspaceTrusted() || !this.threads.includes(session)) { return; }
				session.title = chatTitle(name);
				this.saveHistory();
				this.publish();
				break;
			}
			case 'copyChat':
				await this.clipboard.writeText(chatMarkdown(session));
				this.notifications.info(t("Copied chat as Markdown."));
				break;
			case 'exportChat':
				this.switchMode(false);
				await this.editors.openEditor({ resource: undefined, contents: chatMarkdown(session), languageId: 'markdown', options: { pinned: true } });
				break;
		}
	}

	private makeStartViews(): void {
		const shell = this.layout.mainContainer;
		const launcher = this.launcher;
		launcher.hidden = true;
		launcher.setAttribute('aria-label', t("Start"));
		shell.append(launcher);
		const content = dom.append(launcher, dom.$('.launch-content'));
		const heading = dom.append(content, dom.$('h1'));
		dom.append(heading, dom.$('.codenith-mark'));
		heading.append('Codenith');
		const action = (parent: HTMLElement, title: string, run: () => Promise<unknown>, icon?: string) => {
			const item = dom.append(parent, dom.$('button', { type: 'button' }));
			if (icon) { dom.append(item, dom.$('span.codicon.codicon-' + icon, { 'aria-hidden': 'true' })); }
			item.append(title);
			this._register(dom.addDisposableListener(item, 'click', () => run().catch(error => this.notifications.error(error))));
			return item;
		};
		action(content, t("Sign in"), () => this.openCloud(true)).className = 'launch-signin';
		const actions = dom.append(content, dom.$('.launch-actions'));
		action(actions, t("Open project"), () => this.commands.executeCommand('workbench.action.files.openFolder'), 'folder-opened');
		action(actions, t("Clone repo"), () => this.commands.executeCommand('git.clone'), 'repo-clone');
		action(actions, t("Connect via SSH"), () => this.sshProjects(), 'terminal');
		const recent = dom.append(content, dom.$('.launch-recent'));
		dom.append(recent, dom.$('h2', {}, t("Recent projects")));
		const list = dom.append(recent, dom.$('.launch-list'));
		void this.recents.getRecentlyOpened().then(({ workspaces }) => {
			if (!launcher.isConnected) { return; }
			for (const item of workspaces.slice(0, 8)) {
				const folder = isRecentFolder(item);
				const uri = folder ? item.folderUri : item.workspace.configPath;
				const row = action(list, item.label || basename(uri), () => this.host.openWindow(
					[folder ? { folderUri: uri } : { workspaceUri: uri }], { remoteAuthority: item.remoteAuthority }));
				row.title = uri.fsPath;
				dom.append(row, dom.$('span', {}, uri.fsPath));
			}
			if (!list.childElementCount) { dom.append(list, dom.$('small', {}, t("No recent projects"))); }
		}, () => { recent.hidden = true; });

		this.layout.getContainer(mainWindow, Parts.EDITOR_PART)?.append(this.shortcuts);
		dom.append(this.shortcuts, dom.$('.codenith-mark'));
		const entries = [
			[t("New Agent"), 'codenith.editorChat'],
			[t("Show Terminal"), 'workbench.action.terminal.toggleTerminal'],
			[t("Toggle Files"), 'workbench.action.toggleSidebarVisibility'],
			[t("Search Files"), 'workbench.action.quickOpen'],
			[t("Open Browser"), 'codenith.browser']
		];
		for (const [label, id] of entries) {
			const row = action(this.shortcuts, label, () => this.commands.executeCommand(id));
			const chord = this.keys.lookupKeybinding(id)?.getLabel();
			const badge = dom.append(row, dom.$('span'));
			for (const key of chord?.split('+') ?? []) { dom.append(badge, dom.$('kbd', {}, key)); }
		}
		const update = () => {
			this.shortcuts.hidden = this.editors.count !== 0 || !this.workspace.getWorkspace().folders.length;
			if (!launcher.hidden && (this.editors.count || this.workspace.getWorkspace().folders.length)) {
				this.switchMode(false, false);
			}
		};
		this._register(this.editors.onDidVisibleEditorsChange(update));
		this._register(this.workspace.onDidChangeWorkspaceFolders(update));
		this._register(toDisposable(() => { launcher.remove(); this.shortcuts.remove(); }));
		update();
	}

	private async openDock(): Promise<void> {
		await this.views.openView(assistantId + '.chat', false);
		if (!this.overlay.hidden || !this.layout.isVisible(Parts.AUXILIARYBAR_PART)) { return; }
		if (!this.storage.getBoolean('codenith.editor.sized', StorageScope.WORKSPACE, false) && this.layout.mainContainer.clientWidth > 960) {
			const width = this.layout.mainContainer.clientWidth;
			for (const [part, fraction] of [[Parts.AUXILIARYBAR_PART, .285], [Parts.SIDEBAR_PART, .17]] as const) {
				this.layout.setSize(part, { ...this.layout.getSize(part), width: Math.round(width * fraction) });
			}
			this.storage.store('codenith.editor.sized', true, StorageScope.WORKSPACE, StorageTarget.MACHINE);
		}
	}

	start(): void {
		const title = this.layout.getContainer(mainWindow, Parts.TITLEBAR_PART)?.querySelector('.titlebar-right');
		title?.prepend(this.switcher);
		this.makeStartViews();
		this.switcher.setAttribute('role', 'group');
		this.switcher.setAttribute('aria-label', t("Workspace mode"));
		for (const name of ['agent', 'split', 'editor']) {
			const button = dom.append(this.switcher, dom.$('button', { type: 'button' }, name === 'agent' ? t("Agent") : name === 'split' ? t("Split") : t("Editor")));
			button.dataset.mode = name;
			button.title = button.textContent || name;
			button.setAttribute('aria-label', button.title);
			const icon = dom.$('span.codicon.codicon-' + (name === 'agent' ? 'sparkle' : name === 'split' ? 'layout-sidebar-left' : 'code'), { 'aria-hidden': 'true' });
			button.prepend(icon);
			this._register(dom.addDisposableListener(button, 'click', () => this.switchMode(name !== 'editor', true, name === 'split')));
		}
		const settings = dom.append(this.switcher, dom.$('button.codicon.codicon-settings-gear', { type: 'button', title: t("Settings"), 'aria-label': t("Settings") }));
		this._register(dom.addDisposableListener(settings, 'click', () => {
			this.pendingSettings = !this.agent;
			this.switchMode(true);
			if (!this.pendingSettings) { void this.agent?.postMessage({ type: 'settings' }); }
		}));
		this.overlay.hidden = true;
		this.layout.mainContainer.append(this.overlay);
		const resize = () => {
			const hidden = this.overlay.style.top === '0px';
			this.overlay.style.top = this.layout.mainContainerOffset.top + 'px';
			this.layout.mainContainer.style.setProperty('--codenith-title-height', this.overlay.style.top);
			if (this.agent && hidden !== (this.overlay.style.top === '0px')) { this.publish(); }
		};
		this._register(this.layout.onDidLayoutMainContainer(resize));
		this._register(this.layout.onDidChangePartVisibility(resize));
		this._register(toDisposable(() => {
			this.controller?.cancel();
			this.completion?.cancel();
			this.closePreview();
			for (const controller of this.delegates.values()) { controller.cancel(); }
			this.switcher.remove();
			this.layout.mainContainer.classList.remove('codenith-split');
			this.toolRequest?.cancel();
			this.overlay.remove();
		}));
		resize();
		void this.validateRecovery();
		const saved = this.storage.get(modeKey, StorageScope.WORKSPACE);
		if (!this.workspace.getWorkspace().folders.length && !this.editors.count) {
			this.launcher.hidden = false;
			this.layout.mainContainer.classList.add('codenith-starting');
			this.publish();
		} else {
			this.switchMode(saved === 'split' || saved === 'agent', false, saved === 'split');
		}
	}

	private switchMode(agent: boolean, persist = true, coding = false): void {
		this.launcher.hidden = true;
		this.layout.mainContainer.classList.remove('codenith-starting');
		const mode = coding ? 'split' : agent ? 'agent' : 'editor';
		if (persist) {
			this.speech?.source.cancel();
			this.storage.store(modeKey, mode, StorageScope.WORKSPACE, StorageTarget.MACHINE);
		}
		for (const button of this.switcher.querySelectorAll('button')) {
			button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
		}
		this.overlay.hidden = !agent;
		this.layout.mainContainer.classList.toggle('codenith-in-agent', agent && !coding);
		if (coding !== this.coding) {
			this.coding = coding;
			this.layout.mainContainer.classList.toggle('codenith-split', coding);
			if (coding) {
				this.previousBars = { auxiliary: this.layout.isVisible(Parts.AUXILIARYBAR_PART), sidebar: this.layout.isVisible(Parts.SIDEBAR_PART) };
				this.layout.setPartHidden(true, Parts.AUXILIARYBAR_PART);
				this.layout.setPartHidden(false, Parts.SIDEBAR_PART);
				void this.commands.executeCommand('workbench.view.explorer');
			} else if (this.previousBars) {
				this.layout.setPartHidden(!this.previousBars.sidebar, Parts.SIDEBAR_PART);
				this.layout.setPartHidden(!this.previousBars.auxiliary, Parts.AUXILIARYBAR_PART);
				this.previousBars = undefined;
			}
			this.layout.layout();
		}
		if (agent) {
			this.completion?.cancel();
			if (!this.agent) { this._register(this.mount(this.overlay, false)); }
			this.agent?.focus();
		} else {
			void this.openDock();
			getCodeEditor(this.editors.activeTextEditorControl)?.focus();
		}
		this.publish();
	}

	mount(parent: HTMLElement, docked: boolean) {
		const webview = this.webviews.createWebviewElement({
			providedViewType: docked ? 'codenith.editor' : 'codenith.agent', title: 'Codenith', extension: undefined,
			options: { disableServiceWorker: true }, contentOptions: { allowScripts: true, localResourceRoots: [], enableCommandUris: false }
		});
		this.surfaces.add(webview);
		if (docked) { this.sidebar = webview; } else { this.agent = webview; }
		webview.mountTo(parent, mainWindow);
		const listener = webview.onMessage(event => {
			this.handle(event.message as Request, webview).catch(error => this.warn(error.message));
		});
		this.template ??= this.loadTemplate();
		void this.template.then(html => {
			if (this.surfaces.has(webview)) {
				webview.setHtml(html.replace('{{surface}}', docked ? 'dock' : 'full').replaceAll('{{nonce}}', generateUuid().replaceAll('-', '')));
			}
		}, error => this.notifications.error(error));
		return toDisposable(() => {
			if (this.speech?.sender === webview) { this.speech.source.cancel(); }
			if (this.sidebar === webview) { this.sidebar = undefined; this.readyDock = undefined; }
			this.surfaces.delete(webview);
			listener.dispose();
			webview.dispose();
		});
	}

	private async loadTemplate(): Promise<string> {
		const load = async (name: string) => (await this.fileService.readFile(
			FileAccess.asFileUri(('vs/workbench/contrib/codenith/electron-browser/media/agent.' + name) as Parameters<typeof FileAccess.asFileUri>[0])
		)).value.toString();
		const [html, css, js] = await Promise.all([load('html'), load('css'), load('js')]);
		return html.replace(/\[\[([^\]]+)\]\]/g, (_, text: string) => t(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;'))
			.replace('{{style}}', () => css).replace('{{script}}', () => js);
	}

	private warn(message: string): void {
		this.surfaces.forEach(panel => void panel.postMessage({ type: 'warning', message }));
	}

	async run(name: string): Promise<void> {
		try {
			switch (name) {
				case 'updates': {
					const status = await this.channel.call<string>('windowsUpdate', { action: 'status' }).catch(() => '');
					if (!status) {
						await this.opener.open(URI.parse('https://github.com/0xaditya-sys/pascal.codes/releases'), { openExternal: true });
						break;
					}
					const choice = await this.quick.pick([
						{ label: t("Check now"), action: 'check' },
						{ label: t("Enable automatic updates"), action: 'enable' },
						{ label: t("Disable automatic updates"), action: 'disable' }
					], { title: status });
					if (choice) { this.notifications.info(await this.channel.call<string>('windowsUpdate', { action: choice.action })); }
					break;
				}
				case 'threadSync': await this.cloudMenu(); break;
				case 'runCloudAgent': await this.openCloudAgent(); break;
				case 'environments': await this.cloudEnvironments(); break;
				case 'cloudAccount': await this.openCloud(true); break;
				case 'openCloud': await this.openCloud(); break;
				case 'webHandoff': await this.copyForWeb(); break;
				case 'ssh': await this.sshProjects(); break;
				case 'toggle': this.switchMode(this.overlay.hidden); break;
				case 'chatHistory': this.focusChat('history'); break;
				case 'focusChat': this.focusChat('focus'); break;
				case 'forkChat': case 'renameChat': case 'copyChat': case 'exportChat':
					await this.chatAction(name, this.current?.id);
					break;
				case 'editorChat':
					this.select();
					this.focusChat('focus');
					break;
				case 'browser':
					this.pendingBrowser = !this.agent;
					this.switchMode(true);
					if (!this.pendingBrowser) { void this.agent?.postMessage({ type: 'browser' }); }
					break;
				case 'newThread': this.select(); this.switchMode(true); break;
				case 'comparePatches': await this.compareModels({ type: 'compare', id: this.current?.id }, true); break;
				case 'specialists': await this.specialists(); break;
				case 'implementPlan': await this.implementPlan(); break;
				case 'resumeTask': await this.resumeTask(); break;
				case 'restoreBatch': await this.restoreBatch(); break;
				case 'debugLoop': await this.debugLoop(); break;
				case 'runGoal': await this.checkGoal(); break;
				case 'personalRules': {
					const key = 'codenith.personalRules';
					const value = await this.quick.input({ title: t("Personal coding instructions"), prompt: t("Shared with the model on coding tasks across projects. Clear to disable. Never include secrets."),
						value: this.storage.get(key, StorageScope.PROFILE) ?? '', validateInput: async input => input.length > 3000 ? t("Limit your instructions to 3,000 characters.") : undefined });
					if (value !== undefined) { this.storage.store(key, value.trim(), StorageScope.PROFILE, StorageTarget.MACHINE); }
					break;
				}
				case 'predictEdit': await this.predictEdit(); break;
				case 'nextEdit': await this.nextEdit(); break;
				case 'previousEdit': await this.nextEdit(-1); break;
				case 'nextChange': await this.jumpChange(1); break;
				case 'previousChange': await this.jumpChange(-1); break;
				case 'editDiagnostic': await this.askSelection(true, true); break;
				case 'editFiles': await this.editProjectFiles(); break;
				case 'undoEdit': await this.undoReviewedEdit(); break;
				case 'configure': await this.configure(); break;
				case 'ask': await this.askSelection(false); break;
				case 'edit': await this.askSelection(true); break;
				case 'complete':
					if (this.model.provider === 'local') { await this.configure(); return; }
					this.inlineRequested = true;
					try { await this.commands.executeCommand('editor.action.inlineSuggest.trigger'); }
					finally { this.inlineRequested = false; }
			}
		} catch (error) { this.notifications.error(error); }
	}

	private async predictEdit(): Promise<void> {
		this.nextHint.clear();
		const active = this.activeFile(), origin = this.rename;
		if (!active || !this.trust.isWorkspaceTrusted()) { return; }
		if (!origin || origin.doc !== active.doc) { this.notifications.info(t("Rename an identifier in the editor first.")); return; }
		const { root, path, doc, editor } = active;
		const pos = editor.getPosition();
		if (!pos) { return; }
		const valid = () => this.trust.isWorkspaceTrusted() && this.rename === origin && !doc.isDisposed() &&
			doc.getVersionId() === origin.version && editor.getPosition()?.equals(pos) && this.activeFile()?.doc === doc;
		const change = origin.change;
		const cancel = new CancellationTokenSource();
		const changed = doc.onDidChangeContent(() => cancel.cancel());
		const moved = editor.onDidChangeCursorSelection(() => cancel.cancel());
		let remote: Destination[];
		try {
			remote = await this.channel.call<Destination[]>('destinations', { root, path, rename: change }, cancel.token);
		} catch (error) {
			if (cancel.token.isCancellationRequested) { return; }
			throw error;
		} finally { changed.dispose(); moved.dispose(); cancel.dispose(); }
		if (!valid()) { return; }
		const folder = this.workspace.getWorkspaceFolder(doc.uri);
		if (!folder) { return; }
		const picks = destinations(change, path, doc.getValue(), path, pos.lineNumber);
		const seen = new Set<string>();
		for (const target of remote) {
			const open = this.models.getModel(URI.joinPath(folder.uri, target.path));
			if (!open) { picks.push(target); }
			else if (!seen.has(target.path) && open.getValueLength() <= 262144) {
				seen.add(target.path);
				picks.push(...destinations(change, target.path, open.getValue(), path, 0));
			}
		}
		if (!picks.length) { this.notifications.info(t("No related edit found for {0} → {1}.", change.from, change.to)); return; }
		const picked = await this.quick.pick(picks.sort(byRelevance).slice(0, 32).map(target => ({
			label: target.path + ':' + target.line, description: target.original.trim().slice(0, 180), target
		})), { title: t("Predict edit · {0} → {1}", change.from, change.to), placeHolder: t("Enter to jump. Tab to accept the rewrite in the editor.") });
		if (!picked || !valid()) { return; }
		const target = picked.target;
		const checked = await this.channel.call<{ path: string; text: string | null }>('check', { root, path: target.path });
		if (!valid() || checked.text === null) { return; }
		const uri = URI.file(checked.path);
		await this.editors.openEditor({ resource: uri, options: { pinned: true, selection: { startLineNumber: target.line, startColumn: target.column } } });
		const next = this.activeFile();
		if (!next || next.root !== root || next.path !== target.path || !this.trust.isWorkspaceTrusted() ||
			doc.isDisposed() || doc.getVersionId() !== origin.version || next.doc.getLineCount() < target.line ||
			next.doc.getLineContent(target.line) !== target.original) { return; }
		this.prediction = { doc: next.doc, version: next.doc.getVersionId(), target, change };
		await this.commands.executeCommand('editor.action.inlineSuggest.trigger');
	}

	private closePreview(): void {
		this.speech?.source.cancel();
		this.previewSequence++;
		void this.channel.call('preview', { root: this.root, preview: { action: 'close' } }).catch(() => undefined);
	}

	private select(thread?: Session): void {
		if (thread !== this.current) { this.followUps.pause(); }
		if (thread) {
			const slot = this.beside.indexOf(thread);
			if (slot >= 0) {
				if (this.current && this.current.root === thread.root && this.threads.includes(this.current)) { this.beside[slot] = this.current; }
				else { this.beside.splice(slot, 1); }
			}
		}
		this.toolRequest?.cancel();
		this.closePreview();
		this.skill = undefined;
		this.current = thread;
		if (thread) { this.root = thread.root; }
		this.files.clear();
		this.extra.clear();
		this.selection = undefined;
		this.lastReviewed = undefined;
		this.saveHistory();
		void this.validateRecovery();
		this.publish();
	}

	/** Report conflicts on reopen. Apply and restore still check again at the time of the action. */
	private async validateRecovery(): Promise<void> {
		const session = this.current;
		if (!session || !this.trust.isWorkspaceTrusted()) { return; }
		const edits = session.turns.flatMap(turn => turn.edits).filter(edit => this.recovered.has(edit));
		for (const edit of edits) { this.recovered.set(edit, 'checking'); }
		for (const edit of edits) {
			if (session !== this.current || !this.trust.isWorkspaceTrusted()) { return; }
			try {
				const { path, text } = await this.channel.call<{ path: string; text: string | null }>('check', { root: session.root, path: edit.path });
				const uri = URI.file(path);
				const buffer = this.models.getModel(uri)?.getValue();
				const dirty = this.textFiles.isDirty(uri);
				const valid = edit.state === 'applied' ? canRestore(edit, text, buffer, dirty) :
					!dirty && text === edit.before && (buffer === undefined || buffer === text?.replace(/^\uFEFF/, ''));
				if (this.recovered.has(edit)) { this.recovered.set(edit, valid ? 'ready' : 'changed'); }
			} catch {
				if (this.recovered.has(edit)) { this.recovered.set(edit, 'unavailable'); }
			}
		}
		if (edits.length && session === this.current) { this.publish(); }
	}

	private get activeTask(): Session | undefined {
		return this.current && this.delegates.has(this.current) ? this.current : this.running;
	}

	private canContinue(session: Session): boolean {
		return this.trust.isWorkspaceTrusted() && this.current === session && session.root === this.root && this.mode === 'agent' &&
			!this.applying && !this.toolRequest && !this.selection && !this.files.size && !this.extra.size && !this.skill &&
			!session.turns.some(turn => turn.edits.some(edit => edit.state === 'pending'));
	}

	private projectBranch(trusted: boolean): string | undefined {
		const repository = trusted && this.root ? Array.from(this.scm.repositories).find(
			repo => repo.provider.rootUri?.fsPath === this.root
		) : undefined;
		if (repository !== this.repository) {
			this.repository = repository;
			this.watchBranch.value = repository && autorun(reader => {
				repository.provider.historyProvider.read(reader)?.historyItemRef.read(reader);
				this.refreshBranch.schedule();
			});
		}
		return repository?.provider.historyProvider.get()?.historyItemRef.get()?.name;
	}

	/** Change defaults only. Explicit editor and workspace color customizations keep precedence. */
	private syncPalette(appearance: Appearance): void {
		const palette = appearance.separateEditor ? undefined : appearance.theme === 'custom' ? appearance.colors :
			appearance.theme === 'midnight' ? { background: '#0f1629', foreground: '#f0f3ff', accent: accentColors[appearance.accent ?? 'white'].dark } : undefined;
		const key = palette ? JSON.stringify(palette) : '';
		if (key === this.paletteKey) { return; }
		this.paletteKey = key;
		const previous = this.paletteDefaults;
		const light = lightAppearance(appearance);
		this.paletteDefaults = palette && { overrides: { 'workbench.colorCustomizations': {
			[light ? '[Default Light Modern]' : '[Default Dark Modern]']: workbenchColors(light, palette)
		} } };
		Registry.as<IConfigurationRegistry>(ConfigurationExtensions.Configuration).deltaConfiguration({
			removedDefaults: previous ? [previous] : [],
			addedDefaults: this.paletteDefaults ? [this.paletteDefaults] : []
		});
	}

	/** Update only the live count. Rebuilding the transcript mid-stream interrupts text selection and scrolling. */
	private publishMeter(session: Session, turn: Turn): void {
		if (!this.trust.isWorkspaceTrusted() || this.current !== session) { return; }
		const text = this.usageLabel(turn);
		this.surfaces.forEach(surface => void surface.postMessage({ type: 'meter', id: session.id, text }));
	}

	private usageLabel(turn: Turn): string | undefined {
		if (!turn.usage) { return; }
		const calls = t("Model requests · {0}/{1}", turn.usage.used, turn.usage.limit);
		const meter = turn.meter;
		if (!meter) { return calls; }
		const tokens = t("{0} in · {1} out", meter.input, meter.output);
		const cost = meter.micros === undefined ? t("Price unavailable") : t("Est. USD {0}", dollars(meter.micros));
		return [calls, meter.estimated ? t("Estimated tokens · {0}", tokens) : t("Tokens · {0}", tokens), cost].join(' · ');
	}

	private publish(): void {
		if (this.cloudLink && (this.current !== this.cloudLink.session || this.root !== this.cloudLink.session.root || !this.trust.isWorkspaceTrusted())) { this.stopCloud(); }
		if (this.sync && this.sync.root !== this.root) { this.stopSync(); }
		
		const trusted = this.trust.isWorkspaceTrusted();
		for (let i = this.beside.length - 1; i >= 0; i--) {
			const item = this.beside[i];
			if (!trusted || item.root !== this.root || item === this.current || !this.threads.includes(item)) { this.beside.splice(i, 1); }
		}
		const panels = this.beside.map(session => ({
			id: session.id, title: session.title, busy: this.running === session || this.delegates.has(session),
			draft: this.cloudDrafts.get(session.id), omitted: Math.max(0, session.turns.length - 14),
			turns: session.turns.slice(-14).map(turn => ({
				prompt: turn.prompt, answer: turn.answer, draft: turn.draft, step: turn.steps.at(-1), checkpoint: turn.checkpoint,
				edits: turn.edits.map(edit => ({ path: edit.path, state: edit.state }))
			}))
		}));
		const folders = this.roots.map(folder => ({ name: folder.name, selected: folder.uri.fsPath === this.root, threads: this.threads
			.filter(thread => thread.root === folder.uri.fsPath)
			.map(thread => ({
				id: thread.id, title: thread.title, when: thread.when,
				last: trusted ? thread.turns.at(-1)?.answer : undefined, pending: thread.turns.some(turn => turn.edits.some(e => e.state === 'pending')),
				busy: thread === this.running || this.delegates.has(thread)
			})) }));
		const turns = this.trust.isWorkspaceTrusted() && this.current ? this.current.turns.map(turn => ({
			comparison: turn.comparison?.flatMap(id => {
				const child = this.threads.find(item => item.id === id && item.parentId === this.current?.id && item.root === this.root);
				if (!child) { return []; }
				const response = child.turns[0];
				return [{ id, title: child.title, text: response?.answer || response?.draft || response?.steps.at(-1) || '',
					usage: response && this.usageLabel(response) }];
			}),
			usage: this.usageLabel(turn), expired: turn.expired, checkpoint: turn.checkpoint, prompt: turn.prompt, steps: turn.steps, answer: turn.answer, draft: turn.draft, index: turn.index,
			sources: turn.sources, context: turn.context, contextSize: turn.contextSize, mode: turn.mode, check: turn.check, recommendation: turn.recommendation,
			edits: turn.edits.map(edit => {
				const recovery = this.recovered.get(edit);
				const visible = recovery !== 'checking' && recovery !== 'unavailable';
				const review = visible && edit.state === 'pending' ? this.proposal(edit) : undefined;
				return {
					path: edit.path, state: edit.state, vote: review && review.candidate() === edit.after ? this.cloudVotes.get(edit) : undefined, recovery, ...lineStats({ ...edit, after: review?.candidate() ?? edit.after }),
					hunks: review?.preview(), version: review?.version
				};
			})
		})) : [];
		const appearance = normalizeAppearance(this.storage.getObject<Appearance>(appearanceKey, StorageScope.PROFILE));
		this.syncPalette(appearance);
		const container = this.layout.mainContainer;
		container.dataset.codenithTheme = appearance.theme;
		container.classList.toggle('codenith-separate', !!appearance.separateEditor);
		const colors = accentColors[appearance.accent ?? 'white'];
		const nativeLight = this.themes.getColorTheme().type === 'light' || this.themes.getColorTheme().type === 'hcLight';
		const customAccent = !appearance.separateEditor && appearance.theme === 'custom' && lightAppearance(appearance) === nativeLight;
		container.style.setProperty('--codenith-accent', customAccent ? appearance.colors!.accent : nativeLight ? colors.light : colors.dark);
		container.style.setProperty('--codenith-agent-accent', appearance.theme === 'custom' ? appearance.colors!.accent : lightAppearance(appearance) ? colors.light : colors.dark);
		this.layout.mainContainer.style.setProperty('--codenith-chrome', appearance.colors?.background ?? '');
		this.layout.mainContainer.style.setProperty('--codenith-text', appearance.colors?.foreground ?? '');
		const state = {
			type: 'state', branch: this.projectBranch(trusted), nativeModes: this.switcher.isConnected && this.layout.mainContainerOffset.top > 0, coding: this.coding, appearance, folders, panels, previewSizes, cloudRev: this.cloudLink?.rev, cloudPlan: this.cloudLink?.plan, cloudDraft: trusted ? (this.current ? this.cloudDrafts.get(this.current.id) : this.newDrafts.get(this.root)) : undefined, sshStatus: this.sync?.status, root: this.roots.find(f => f.uri.fsPath === this.root)?.name,
			id: this.current?.id, title: this.current?.title, turns, busy: !!this.activeTask, running: this.activeTask?.id, steerable: !!this.activeAgentId && this.current === this.running,
			followUps: this.current && this.trust.isWorkspaceTrusted() ? this.followUps.list(this.current) : [],
			queueToken: this.current && this.current === this.running && this.canContinue(this.current) ? this.followUps.token(this.current) : undefined,
			canResume: this.current && !this.activeTask && this.canContinue(this.current),
			slots: 3 - this.delegates.size,
			offline: this.model.provider === 'local',
			toolRunning: !!this.toolRequest, automaticTools: this.automaticTools, skill: this.skill?.name,
			workers: trusted ? this.threads.filter(session => session.root === this.root &&
				(this.delegates.has(session) || (session.parentId && session.parentId === this.current?.id))).map(session => {
				const first = session.turns[0];
				return {
					id: session.id, title: session.title, parentId: session.parentId, busy: this.delegates.has(session),
					step: first?.steps.at(-1), count: first?.steps.length ?? 0, usage: first?.usage, outcome: first?.workerOutcome,
					summary: first?.answer.slice(0, 180), pending: session.turns.reduce((total, turn) => total + turn.edits.filter(edit => edit.state === 'pending').length, 0)
				};
			}) : [],
			parentId: this.current?.parentId && this.threads.find(item => item.id === this.current?.parentId && item.root === this.root)?.id,
			modelSummary: this.modelSummary(), mode: this.mode, checks, trusted: this.trust.isWorkspaceTrusted(), model: this.autoRoutes ? t("Auto · {0} models", this.autoRoutes.length) : this.model.name, files: [...this.files], extra: [...this.extra.keys()], earlier: this.threads.filter(item => item.root === this.root && item !== this.current).slice(0, 30).map(item => ({ id: item.id, title: item.title })), selection: this.selection?.path ?? '',
			activeFile: trusted ? this.activeFile()?.path : undefined, automatic: this.automatic && this.model.provider !== 'local'
		};
		this.surfaces.forEach(panel => void panel.postMessage(state));
	}

	private checkWorkspace(): void {
		if (!this.trust.isWorkspaceTrusted()) { throw Error(t("Trust this folder to use agent tools.")); }
		if (!this.root || !this.roots.some(f => f.uri.fsPath === this.root)) {
			throw Error(t("Open a local project folder first."));
		}
	}

	private async handle(request: Request, sender?: IWebviewElement): Promise<void> {
		switch (request?.type) {
			case 'preference':
				if (sender && this.surfaces.has(sender)) { await this.preference(request.key); }
				return;
			case 'importSettings':
				if (sender && this.surfaces.has(sender)) { await this.importPreferences(request.prompt); }
				return;
			case 'appearance':
				if (sender && this.surfaces.has(sender) && request.appearance) {
					const appearance = normalizeAppearance(request.appearance);
					if (!appearance.separateEditor) {
						const id = appearance.theme === 'contrast' ? 'Default High Contrast' : lightAppearance(appearance) ? 'Default Light Modern' : 'Default Dark Modern';
						const target = (await this.themes.getColorThemes()).find(theme => theme.settingsId === id);
						if (target && target.id !== this.themes.getColorTheme().id) {
							await this.themes.setColorTheme(target, 'auto');
						}
					}
					this.storage.store(appearanceKey, appearance, StorageScope.PROFILE, StorageTarget.MACHINE);
					this.publish();
				}
				return;
			case 'cloudDraft': {
				if (!this.trust.isWorkspaceTrusted() || typeof request.prompt !== 'string') { return; }
				const text = request.prompt;
				if (request.id && this.beside.some(item => item.id === request.id)) {
					this.cloudDrafts.set(request.id, text);
					return;
				}
				if (request.id !== this.current?.id) { return; }
				if (this.current) { this.cloudDrafts.set(this.current.id, text); }
				else { this.newDrafts.set(this.root, text); }
				for (const surface of this.surfaces) {
					if (surface !== sender) { void surface.postMessage({ type: 'cloudDraft', id: request.id, text }); }
				}
				return;
			}
			case 'mode':
				if (!this.activeTask && (request.mode === 'agent' || request.mode === 'plan' || request.mode === 'ask' || request.mode === 'debug')) {
					this.toolRequest?.cancel();
					this.mode = request.mode;
					this.saveHistory();
					this.publish();
				}
				return;
			case 'nextEdit': await this.nextEdit(); return;
			case 'previousEdit': await this.nextEdit(-1); return;
			case 'ready':
				this.publish();
				if (sender && sender === this.sidebar) { this.readyDock = sender; }
				if (sender && sender === this.sidebar && this.pendingDockAction) {
					void sender.postMessage({ type: this.pendingDockAction });
					this.pendingDockAction = undefined;
				}
				if (sender && sender === this.agent) {
					if (this.pendingBrowser) { this.pendingBrowser = false; void sender.postMessage({ type: 'browser' }); }
					if (this.pendingSettings) { this.pendingSettings = false; void sender.postMessage({ type: 'settings' }); }
				}
				return;
			case 'updates': await this.run('updates'); return;
			case 'browser': await this.run('browser'); return;
			case 'codeSearch':
				if (!this.coding) { this.switchMode(false); }
				await this.commands.executeCommand('workbench.action.quickOpen');
				return;
			case 'splitWorkspace': this.switchMode(true, true, true); return;
			case 'editor': this.switchMode(false); return;
			case 'agent': this.switchMode(true); return;
			case 'automatic': {
				this.checkWorkspace();
				if (this.model.provider === 'local') { await this.configure(); }
				if (this.model.provider === 'local') { return; }
				if (!this.automatic && !(await this.dialogs.confirm({
					message: t("Enable automatic Tab suggestions in this workspace?"),
					detail: t("While you type, nearby code from eligible files will be sent to {0}. Model charges may apply.", this.tabModel().name),
					primaryButton: t("Enable Suggestions")
				})).confirmed) { return; }
				this.automatic = !this.automatic;
				this.completion?.cancel();
				this.storage.store(autoKey, this.automatic ? JSON.stringify(this.tabModel()) : '', StorageScope.WORKSPACE, StorageTarget.MACHINE);
				this.publish();
				return;
			}
			case 'context': await this.askSelection(false); return;
			case 'edit': await this.askSelection(true); return;
			case 'openFile': await this.commands.executeCommand('workbench.action.files.openFile'); return;
			case 'new': this.newDrafts.delete(this.root); this.select(); return;
			case 'configure': await this.configure(); return;
			case 'threadSync': await this.cloudMenu(); return;
			case 'runCloudAgent': await this.openCloudAgent(); return;
			case 'environments': await this.cloudEnvironments(); return;
			case 'cloudAccount': await this.openCloud(true); return;
			case 'openCloud': await this.openCloud(); return;
			case 'webHandoff': await this.copyForWeb(); return;
			case 'ssh': await this.sshProjects(); return;
			case 'openFolder': await this.commands.executeCommand('workbench.action.files.openFolder'); return;
			case 'trust': await this.commands.executeCommand('workbench.trust.manage'); return;
			case 'choose': await this.chooseRoot(); return;
			case 'thread': {
				const selected = this.threads.find(thread => thread.id === request.id);
				if (selected && this.roots.some(folder => folder.uri.fsPath === selected.root)) { this.select(selected); }
				return;
			}
			case 'delete': {
				const thread = this.threads.find(item => item.id === request.id);
				if (!thread || this.running === thread || this.delegates.has(thread)) { return; }
				const label = t("Delete");
				if (!(await this.dialogs.confirm({ message: t("Delete thread “{0}” and its proposals?", thread.title), primaryButton: label })).confirmed) { return; }
				if (this.applying || this.running === thread || this.delegates.has(thread) || !this.threads.includes(thread)) { return; }
				this.threads.splice(this.threads.indexOf(thread), 1);
				this.cloudDrafts.delete(thread.id);
				this.storage.remove('codenith.sync.' + thread.id, StorageScope.WORKSPACE);
				if (thread === this.current) { this.select(); }
				this.saveHistory();
				this.publish();
				return;
			}
			case 'cancel': {
				const active = this.activeTask;
				if (!active || active !== this.current || request.id !== active.id) { return; }
				(this.delegates.get(active) ?? this.controller)?.cancel();
				return;
			}
			case 'stopWorker':
				for (const [session, controller] of this.delegates) {
					if (session.id === request.id) { controller.cancel(); }
				}
				return;
		}
		this.checkWorkspace();
		switch (request.type) {
			case 'projectPrompts': {
				const root = this.root, session = this.current;
				const valid = () => this.root === root && this.trust.isWorkspaceTrusted() && this.current === session && sender && this.surfaces.has(sender);
				if (!valid() || session?.id !== request.id) { return; }
				const files = await this.channel.call<string[]>('projectPrompts', { root });
				if (!valid()) { return; }
				if (!files.length) { this.notifications.info(t("Add a Markdown command in .codenith/commands or .cursor/commands, or an .mdc file in either rules folder.")); return; }
				const items = files.map(path => ({
					label: '/' + path.split('/').slice(2).join('/').replace(/\.mdc?$/, ''), description: path, path
				}));
				const direct = typeof request.prompt === 'string' && /^\/[\w-]+(?:\/[\w-]+)+$/.test(request.prompt) ? request.prompt : undefined;
				const options = direct ? items.filter(item => item.label === direct && item.path.endsWith('.md')) : items;
				if (!options.length) { this.notifications.info(t("No matching project command. Use /commands to browse.")); return; }
				const choice = direct && options.length === 1 ? options[0] : await this.quick.pick(options, {
					placeHolder: t("Insert a project command or rule into your draft for review"), matchOnDescription: true
				});
				if (!choice || !valid()) { return; }
				const text = await this.channel.call<string>('readProjectPrompt', { root, path: choice.path });
				if (valid()) { void sender?.postMessage({ type: 'projectPrompt', id: request.id, text, direct }); }
				return;
			}
			case 'searchChats': {
				if (!sender || !this.surfaces.has(sender) || typeof request.prompt !== 'string' || typeof request.key !== 'string') { return; }
				const sessions = this.threads.filter(thread => thread.root === this.root);
				const matches = chatMatches(sessions, request.prompt.slice(0, 250));
				void sender.postMessage({ type: 'chatResults', key: request.key, matches });
				return;
			}
			case 'revealChat': {
				const target = this.threads.find(thread => thread.id === request.id && thread.root === this.root);
				if (!target || !Number.isInteger(request.index) || !target.turns[request.index ?? -1]) { return; }
				if (target !== this.current) { this.select(target); }
				void sender?.postMessage({ type: 'revealChat', id: target.id, index: request.index });
				return;
			}
			case 'forkChat': case 'renameChat': case 'copyChat': case 'exportChat':
				await this.chatAction(request.type, request.id, request.index);
				return;
			case 'beside': {
				const session = this.threads.find(item => item.id === request.id && item.root === this.root);
				if (!session) { return; }
				const index = this.beside.indexOf(session);
				if (index >= 0) { this.beside.splice(index, 1); }
				else if (this.beside.length >= 2) { this.warn(t("Close a side conversation to open another.")); return; }
				else {
					this.beside.push(session);
					if (session === this.current) { this.newDrafts.delete(this.root); this.select(); return; }
				}
				this.publish();
				return;
			}
			case 'checkpoint':
			case 'branch': {
				const session = this.current;
				const index = request.index ?? -1;
				const turn = session?.turns[index];
				if (!session || request.id !== session.id || !turn || !Number.isInteger(index) || this.activeTask || this.applying) { return; }
				if (request.type === 'branch') {
					const branch = checkpointBranch(session, index, generateUuid(), Date.now());
					if (!branch) { return; }
					this.threads.unshift(branch);
					this.select(branch);
					return;
				}
				const name = await this.quick.input({ title: t("Name conversation checkpoint"), value: turn.checkpoint || turn.prompt.split('\n')[0].slice(0, 80) });
				if (!name?.trim() || !this.trust.isWorkspaceTrusted() || this.current !== session || session.turns[index] !== turn || this.activeTask) { return; }
				turn.checkpoint = name.trim().slice(0, 80);
				this.saveHistory();
				this.publish();
				return;
			}
			case 'panelDiff': {
				const session = this.current;
				const index = request.index ?? -1;
				const edit = session?.turns[index]?.edits.find(item => item.path === request.path);
				if (!session || request.id !== session.id || !edit || !Number.isInteger(index) || !sender) { return; }
				if (this.recovered.has(edit)) {
					await this.channel.call('check', { root: session.root, path: edit.path });
					if (session !== this.current || !this.trust.isWorkspaceTrusted() || !this.surfaces.has(sender)) { return; }
				}
				const review = edit.state === 'pending' ? this.proposal(edit) : undefined;
				if (review?.version !== request.version) { this.publish(); return; }
				const ranges = reviewRanges(edit.before, review?.candidate() ?? edit.after);
				void sender.postMessage({ type: 'diff', id: session.id, index, path: edit.path, version: review?.version, state: edit.state, ranges });
				return;
			}
			case 'stopGroup': {
				const parent = this.current;
				if (!parent || parent.id !== request.id) { return; }
				const group = [...this.delegates].filter(([item]) => item.root === parent.root && item.parentId === parent.id);
				if (!group.length || !(await this.dialogs.confirm({ message: t("Stop all running agents in this thread?"), primaryButton: t("Stop agents") })).confirmed) { return; }
				if (this.current !== parent) { return; }
				for (const [child, source] of group) {
					if (this.delegates.get(child) === source) { source.cancel(); }
				}
				return;
			}
			case 'delegate': await this.delegate(request); return;
			case 'skills': await this.pickSkill(); return;
			case 'clearSkill': this.skill = undefined; this.publish(); return;
			case 'mcp': await this.pickTool(); return;
			case 'cancelTool': this.toolRequest?.cancel(); return;
			case 'compare': await this.compareModels(request); return;
			case 'autoDelegate': await this.autoDelegate(request); return;
			case 'returnResult': {
				const child = this.current;
				if (!child?.parentId || child.id !== request.id || this.delegates.has(child)) { return; }
				const parent = this.threads.find(item => item.root === this.root && item.id === child.parentId);
				if (!parent || this.running || this.delegates.has(parent)) { return; }
				const name = t("Thread · {0}", child.title);
				this.select(parent);
				this.extra.set(name, { kind: 'thread', name, sources: child.turns.flatMap(turn => turn.sources ?? []), text: child.turns.map(turn => turn.prompt + '\n' + turn.answer).join('\n').slice(-4000) });
				this.publish();
				return;
			}
			case 'stopSpeech':
				if (sender && this.speech?.sender === sender && this.speech.key === request.key) { this.speech.source.cancel(); }
				return;
			case 'dictate': {
				if (!sender || !request.key) { return; }
				if (request.id !== this.current?.id || this.speech) {
					void sender.postMessage({ type: 'speechDone', key: request.key });
					return;
				}
				const source = new CancellationTokenSource();
				const key = request.key;
				this.speech = { sender, source, key };
				try {
					const consent = await this.dialogs.confirm({
						message: t("Listen for one phrase with Windows speech recognition?"),
						detail: t("Uses your default microphone and installed Windows recognizer for up to 20 seconds. Review the transcript before adding it to your draft."),
						primaryButton: t("Start listening")
					});
					if (!consent.confirmed || source.token.isCancellationRequested || !this.trust.isWorkspaceTrusted() || !this.surfaces.has(sender)) { return; }
					void sender.postMessage({ type: 'listening', key });
					const text = await this.channel.call<string>('dictate', { root: this.root, voice: true }, source.token);
					if (!source.token.isCancellationRequested && request.id === this.current?.id && this.trust.isWorkspaceTrusted()) {
						void sender.postMessage({ type: 'transcript', key, text });
					}
				} catch {
					if (!source.token.isCancellationRequested) { this.warn(t("No speech detected. Check the microphone and installed Windows recognition language, or type the phrase.")); }
				} finally {
					this.speech = undefined;
					source.dispose();
					void sender.postMessage({ type: 'speechDone', key });
				}
				return;
			}
			case 'generateAsset':
			case 'savePng':
			case 'attachPng': {
				if (!sender || sender !== this.agent || request.id !== this.current?.id) { return; }
				const session = this.current;
				const root = this.root;
				const current = () => this.root === root && this.current === session && this.agent === sender && this.trust.isWorkspaceTrusted();
				if (request.type === 'generateAsset') {
					const imagePrompt = request.prompt?.trim();
					try {
						if (!imagePrompt || imagePrompt.length > 600) { return; }
						if (!(await this.dialogs.confirm({
							message: t("Send this image prompt to the local generator?"),
							detail: 'http://127.0.0.1:7860/sdapi/v1/txt2img\n\n' + imagePrompt,
							primaryButton: t("Generate image")
						})).confirmed || !current()) { return; }
						const png = await this.channel.call<string>('generateAsset', { root, imagePrompt });
						if (current()) { void sender.postMessage({ type: 'generated', key: request.key, png }); }
					} finally { void sender.postMessage({ type: 'generationDone', key: request.key }); }
					return;
				}
				const png = request.png;
				if (!previewPng(png)) { this.warn(t("Choose a PNG, JPEG or WebP image up to 2 MiB.")); return; }
				if (request.type === 'savePng') {
					const file = URI.joinPath(URI.file(root), 'visual-' + generateUuid().slice(0, 12) + '.png');
					if (!(await this.dialogs.confirm({ message: t("Save a new PNG in this project?"), detail: file.fsPath, primaryButton: t("Save PNG") })).confirmed || !current()) { return; }
					await this.fileService.createFile(file, decodeBase64(png.slice('data:image/png;base64,'.length)), { overwrite: false });
					this.notifications.info(t("Saved {0}", file.fsPath));
					return;
				}
				if (this.activeTask || this.extra.size >= 8 || [...this.extra.values()].filter(item => item.kind === 'image').length >= 2) {
					this.warn(t("Finish the active request and leave room for a screenshot.")); return;
				}
				if (!(await this.dialogs.confirm({
					message: t("Attach this screenshot to the next message?"),
					detail: t("When you send, the selected model can receive everything visible in this image. Review the draft first."),
					primaryButton: t("Attach screenshot")
				})).confirmed || !current() || this.activeTask || this.extra.size >= 8) { return; }
				const name = t("Screenshot") + ' · ' + generateUuid().slice(0, 6);
				this.extra.set(name, { kind: 'image', name, text: png });
				this.publish();
				void sender.postMessage({ type: 'attachedPng', key: request.key });
				return;
			}
			case 'preview': {
				const preview = request.preview;
				if (!preview) { return; }
				if (preview.action === 'close') { this.closePreview(); return; }
				const sequence = ++this.previewSequence;
				try {
					const capture = await this.channel.call<PreviewCapture>('preview', { root: this.root, preview });
					if (sequence === this.previewSequence && this.trust.isWorkspaceTrusted()) {
						void this.agent?.postMessage({ type: 'capture', ...capture });
					}
				} finally {
					if (sequence === this.previewSequence) { void this.agent?.postMessage({ type: 'captureDone' }); }
				}
				return;
			}
			case 'recheck':
				if (this.current && request.id === this.current.id) { await this.validateRecovery(); }
				return;
			case 'symbols': {
				this.symbolLookup?.cancel();
				const root = this.root;
				const lookup = this.symbolLookup = new CancellationTokenSource();
				try {
					const hits = await this.channel.call('symbols', { root, symbolQuery: request.prompt }, lookup.token);
					if (!lookup.token.isCancellationRequested && root === this.root && this.trust.isWorkspaceTrusted()) {
						this.surfaces.forEach(view => void view.postMessage({ type: 'symbols', hits, id: request.id }));
					}
				} catch (error) {
					if (!lookup.token.isCancellationRequested) { throw error; }
				} finally {
					if (lookup === this.symbolLookup) { this.symbolLookup = undefined; }
					lookup.dispose();
				}
				return;
			}
			case 'mentions': {
				const root = this.root;
				const choices = await this.channel.call<string[]>('mentions', { root });
				if (root === this.root && this.trust.isWorkspaceTrusted()) {
					this.surfaces.forEach(view => void view.postMessage({ type: 'mentions', choices, id: request.id }));
				}
				break;
			}
			case 'source': {
				const session = this.current;
				const ref = session?.turns[request.index ?? -1]?.sources?.[request.hunk ?? -1];
				if (!ref || !session || session.id !== request.id || session.root !== this.root) { return; }
				if (ref.image) {
					const path = await this.channel.call<string>('imageSource', { root: this.root, path: ref.path });
					if (session !== this.current || session.root !== this.root || !this.trust.isWorkspaceTrusted()) { return; }
					this.switchMode(false);
					await this.editors.openEditor({ resource: URI.file(path) });
					return;
				}
				const { path, text } = await this.channel.call<{ path: string; text: string | null }>('check', { root: this.root, path: ref.path });
				if (text === null || session !== this.current || !this.trust.isWorkspaceTrusted()) { return; }
				this.switchMode(false);
				await this.editors.openEditor({ resource: URI.file(path), options: { selection: { startLineNumber: ref.line, startColumn: 1 } } });
				return;
			}
			case 'extra': {
				if (this.extra.size >= 8) { this.warn(t("Choose up to eight files")); return; }
				const kind = request.kind;
				const path = request.path;
				let item: ContextItem | undefined;
				if (kind === 'thread') {
					const thread = this.threads.find(thread => thread.id === request.id && thread.root === this.root);
					if (thread) {
						item = { kind, name: t("Thread · {0}", thread.title), sources: thread.turns.flatMap(turn => turn.sources ?? []), text: thread.turns.map(turn => turn.prompt + '\n' + turn.answer).join('\n').slice(-4000) };
					}
				} else if (kind === 'problems') {
					item = { kind, name: t("Problems") };
				} else if (kind === 'git') {
					item = { kind, name: t("Git Changes") };
				} else if (kind === 'docs') {
					item = { kind, name: t("Project Docs") };
				} else if (kind === 'symbol' && path && allowed(path) && request.symbol && request.line) {
					item = { kind, name: request.symbol + ' · ' + path + ':' + request.line, path, symbol: request.symbol, line: request.line };
				} else if (kind === 'image' && path) {
					item = { kind, name: path, path };
				} else if (kind === 'folder' && path && allowed(path)) {
					item = { kind, name: path + '/', path };
				}
				if (item) { this.extra.set(item.name, item); }
				this.publish();
				return;
			}
			case 'removeExtra':
				if (request.path) { this.extra.delete(request.path); }
				this.publish();
				return;
			case 'mention': {
				if (!request.path || !allowed(request.path)) { return; }
				if (this.files.size >= 8) { this.warn(t("Choose up to eight files")); return; }
				this.files.add(request.path);
				this.publish();
				break;
			}
			case 'queue': {
				const session = this.current;
				if (!session || session !== this.running || session.id !== request.id || !this.canContinue(session) ||
					typeof request.prompt !== 'string' || typeof request.key !== 'string' ||
					!this.followUps.add(session, request.key, request.prompt, generateUuid())) {
					this.warn(t("Could not queue this message. Check the active task and try again."));
					return;
				}
				if (this.cloudDrafts.get(session.id) === request.prompt) { this.cloudDrafts.set(session.id, ''); }
				this.surfaces.forEach(surface => void surface.postMessage({ type: 'queued', id: session.id, text: request.prompt }));
				this.publish();
				return;
			}
			case 'removeQueued':
			case 'resumeQueue': {
				const session = this.current;
				if (!session || request.id !== session.id || typeof request.key !== 'string') { return; }
				if (request.type === 'removeQueued') {
					this.followUps.remove(session, request.key);
					this.publish();
				} else if (!this.activeTask && this.canContinue(session)) {
					const next = this.followUps.take(session, request.key);
					if (next) { await this.send(next, undefined, undefined, false, true); }
				}
				return;
			}
			case 'steer': {
				const session = this.current;
				const requestId = this.activeAgentId;
				if (!requestId || !session || this.running !== session || request.id !== session.id || typeof request.prompt !== 'string') { return; }
				const accepted = await this.channel.call<boolean>('steer', { root: session.root, steerId: requestId, note: request.prompt });
				if (accepted) {
					if (this.cloudDrafts.get(session.id) === request.prompt) { this.cloudDrafts.set(session.id, ''); }
					this.surfaces.forEach(surface => void surface.postMessage({ type: 'steered', id: session.id, text: request.prompt }));
				} else {
					this.warn(t("Redirect an active model reply with up to 4,000 characters, at most four times per turn."));
				}
				return;
			}
			case 'revisePlan': {
				const session = this.current;
				const turn = session?.turns[request.index ?? -1];
				if (!session || session.id !== request.id || this.running || turn?.mode !== 'plan' || typeof request.prompt !== 'string') { return; }
				const revised = request.prompt.trim();
				if (!revised || revised.length > 12000) { this.warn(t("Plans must contain 1 to 12,000 characters.")); return; }
				turn.answer = revised;
				this.saveHistory();
				this.publish();
				return;
			}
			case 'verify': await this.runCheck(request.command); break;
			case 'isolate': await this.runCheck(request.command, true); break;
			case 'reviewGit':
				this.switchMode(false);
				await this.commands.executeCommand('workbench.view.scm');
				break;
			case 'repair':
				if (this.mode === 'agent') { await this.diagnose(request, true); }
				break;
			case 'diagnose': await this.diagnose(request); break;
			case 'attach': {
				const folder = this.root;
				const files = await this.channel.call<string[]>('list', { root: folder });
				const picked = await this.quick.pick(files.map(label => ({ label })), {
					canPickMany: true, title: t("Attach Project Files"), placeHolder: t("Choose up to eight files")
				});
				if (folder === this.root && picked) {
					for (const { label: path } of picked) { if (this.files.size < 8) { this.files.add(path); } }
					this.publish();
				}
				break;
			}
			case 'remove':
				if (request.path) { this.files.delete(request.path); }
				if (request.path === this.selection?.path) { this.selection = undefined; }
				this.publish();
				break;
			case 'send':
				if (request.id !== this.current?.id) { this.warn(t("The active thread changed. Check your message before sending.")); return; }
				if (typeof request.prompt === 'string' && request.prompt.trim()) {
					await this.send(request.prompt.trim().slice(0, 16000));
				}
				break;
			case 'resolve':
			case 'chooseHunk':
			case 'restore':
			case 'review':
			case 'apply':
			case 'reject': {
				if (this.applying || !this.current || this.current.id !== request.id || !Number.isInteger(request.index)) { return; }
				const edit = this.current.turns[request.index!]?.edits.find(e => e.path === request.path);
				if (!edit) { return; }
				const recovery = this.recovered.get(edit);
				if (request.type !== 'reject' && (recovery === 'checking' || recovery === 'unavailable')) { return; }
				if (request.type === 'review') { await this.review(edit); return; }
				if ((request.type === 'restore' || request.type === 'apply') && this.mode !== 'agent') { this.warn(t("Switch to Agent to apply or restore edits.")); return; }
				if (request.type === 'restore') {
					if (edit.state !== 'applied' || this.running) { return; }
					this.applying = true;
					try { await this.restore(edit); } finally { this.applying = false; this.publish(); }
					return;
				}
				if (edit.state !== 'pending') { return; }
				const review = this.proposal(edit);
				if (request.type === 'resolve') {
					if (request.version !== review.version || this.mode !== 'agent' || this.running) { return; }
					this.applying = true;
					try { await this.resolveProposal(edit, review); } finally { this.applying = false; this.publish(); }
				} else if (request.type === 'chooseHunk') {
					if (request.version !== review.version) { return; }
					if (typeof request.hunk !== 'number' || typeof request.chosen !== 'boolean') { return; }
					review.choose(request.hunk, request.chosen);
				} else if (request.type === 'apply') {
					if (request.version !== review.version || review.candidate() === edit.before) { this.publish(); return; }
					this.applying = true;
					try { await this.apply(edit, review.candidate()); } finally { this.applying = false; }
				} else {
					edit.state = 'rejected';
					this.recovered.delete(edit);
				}
				this.saveHistory();
				this.publish();
				break;
			}
		}
	}


	private readonly cloudTimer = this._register(new RunOnceScheduler(() => void this.pollCloud(), 6000));
	private readonly cloudVotes = new WeakMap<Edit, ReviewVote>();
	private readonly cloudDrafts = new Map<string, string>();
	private cloudLink?: { session: Session; id: string; rev: number; base: string; plan: string; origin: string };
	private cloudGeneration = 0;
	private cloudBusy = false;
	private cloudError = '';

	private stopCloud(): void {
		this.cloudGeneration++;
		this.cloudLink = undefined;
		this.cloudTimer.cancel();
		void this.channel.call('threadSync', { relay: 'stop' }).catch(() => undefined);
	}

	private cloudCall<T>(body: Record<string, unknown>): Promise<T> {
		return this.channel.call<T>('threadSync', { relay: 'call', body });
	}

	private localThread(session: Session, plan: string): SharedThread {
		const doc = threadSnapshot(session, this.cloudDrafts.get(session.id) ?? '', plan, this.cloudVotes);
		const turns = session.turns.filter(turn => !turn.check).slice(-14);
		doc.turns.forEach((turn, index) => turn.edits.forEach((edit, i) => {
			const localEdit = turns[index].edits[i];
			if (edit.state === 'pending') {
				const candidate = this.proposals.get(localEdit)?.candidate() ?? edit.after;
				if (candidate !== edit.after) { edit.after = candidate; delete edit.vote; }
			}
		}));
		return doc;
	}

	private rememberCloud(): void {
		const link = this.cloudLink;
		if (!link) { return; }
		const { session, ...data } = link;
		this.storage.store('codenith.sync.' + session.id, data, StorageScope.WORKSPACE, StorageTarget.MACHINE);
		this.publish();
	}

	private async cloudMenu(): Promise<void> {
		this.checkWorkspace();
		const title = t("Thread Sync");
		const current = this.current;
		const link = this.cloudLink;
		const choices = link ? [
			{ id: 'checkpoint', label: t("Save checkpoint") },
			{ id: 'history', label: t("Restore checkpoint as a new thread") },
			{ id: 'plan', label: t("Edit shared plan") },
			{ id: 'stop', label: t("Disconnect sync") }
		] : [
			...(current ? [{ id: 'share', label: t("Sync this thread") }] : []),
			{ id: 'resume', label: t("Resume a cloud thread") }
		];
		const choice = await this.quick.pick(choices, { title, placeHolder: link ? 'Connected · revision ' + link.rev : 'Pair using your signed-in browser' });
		if (!choice) { return; }
		if (choice.id === 'stop') { this.stopCloud(); this.publish(); return; }
		if (this.activeTask || this.applying || this.cloudBusy || link !== this.cloudLink || current !== this.current) { throw Error('Wait for the active operation to finish.'); }
		if (link && choice.id === 'plan') {
			const value = await this.quick.input({ title, prompt: 'Shared plan', value: link.plan });
			if (value !== undefined && link === this.cloudLink) { link.plan = value; this.publish(); await this.pollCloud('Updated plan'); }
			return;
		}
		if (link && choice.id === 'checkpoint') {
			const label = await this.quick.input({ title, prompt: 'Checkpoint name', value: 'Manual checkpoint' });
			if (label?.trim()) { await this.pollCloud(label.trim().slice(0, 80)); }
			return;
		}
		this.cloudBusy = true;
		const root = this.root;
		const generation = ++this.cloudGeneration;
		try {
			const origin = link?.origin ?? (await this.quick.input({
				title, prompt: 'Your private Codenith Cloud site',
				value: this.storage.get('codenith.cloud.origin', StorageScope.PROFILE, 'https://codenith-cloud.aditya-shank-1160.chatgpt.site'),
				validateInput: async input => /^https:\/\/[a-z0-9-]+\.chatgpt\.site\/?$/i.test(input.trim()) ? undefined : 'Enter the HTTPS address of your private Site.'
			}))?.trim().replace(/\/$/, '').toLowerCase();
			if (!origin) { return; }
			if (!link) {
				const confirmed = await this.dialogs.confirm({
					message: 'Pair with ' + origin + '?',
					detail: 'Keep the signed-in tab open. Sync shares this thread’s last 14 turns, draft, plans, file contents in diffs and review decisions with this site. They may contain secrets. No command or file write is authorized. Switching threads stops sync.',
					primaryButton: 'Pair and sync'
				});
				if (!confirmed.confirmed || current !== this.current || this.root !== root) { return; }
				const fragment = await this.channel.call<string>('threadSync', { relay: 'open', origin });
				if (!await this.opener.open(URI.parse(origin).with({ fragment }), { openExternal: true, allowContributedOpeners: false })) { throw Error('Could not open the pairing tab.'); }
				this.storage.store('codenith.cloud.origin', origin, StorageScope.PROFILE, StorageTarget.MACHINE);
			}
			const { list } = await this.cloudCall<{ list: CloudPoint[] }>({ action: link ? 'syncHistory' : 'syncList', id: link?.id });
			if (!Array.isArray(list) || generation !== this.cloudGeneration || current !== this.current || this.root !== root) { return; }
			this.checkWorkspace();
			if (choice.id === 'share' && current) {
				const saved = this.storage.getObject<{ id: string; rev: number; base: string; plan: string; origin: string }>('codenith.sync.' + current.id, StorageScope.WORKSPACE);
				if (saved?.origin === origin && !this.cloudDrafts.has(current.id) && saved.base) {
					const previous = validateShared(JSON.parse(saved.base));
					this.cloudDrafts.set(current.id, previous.draft);
					this.surfaces.forEach(surface => void surface.postMessage({ type: 'cloudDraft', id: current.id, text: previous.draft }));
				}
				if (saved?.origin === origin && !list.some(item => item.id === saved.id)) {
					throw Error('This thread is missing from the paired account. Check the account before sharing again.');
				}
				this.cloudLink = saved?.origin === origin ? { ...saved, session: current } : { session: current, id: generateUuid(), rev: 0, plan: '', base: '', origin };
			} else {
				if (!list.length) { throw Error('No synced threads yet. Use Sync this thread first.'); }
				const picked = await this.quick.pick(list.map(point => ({ point, label: point.title, description: 'r' + point.rev + ' · ' + point.label + ' · ' + new Date(point.modified).toLocaleString() })), { title });
				if (!picked) { return; }
				const point = await this.cloudCall<CloudPoint>({ action: 'syncRead', id: picked.point.id, rev: picked.point.rev });
				if (generation !== this.cloudGeneration || current !== this.current || this.root !== root || this.activeTask || this.applying) { return; }
				this.checkWorkspace();
				this.receiveCloud(point, origin, !!link);
			}
			this.cloudError = '';
			this.publish();
			this.cloudTimer.schedule(10);
		} finally {
			this.cloudBusy = false;
			if (!this.cloudLink && generation === this.cloudGeneration) { this.stopCloud(); }
		}
	}

	private receiveCloud(point: CloudPoint, origin: string, fork: boolean): void {
		if (!point.doc || !Number.isSafeInteger(point.rev) || point.rev < 1) { throw Error('Invalid checkpoint.'); }
		const doc = validateShared(point.doc);
		const previous = this.cloudLink;
		const same = previous && !fork && this.localThread(previous.session, previous.plan);
		const textOnly = (thread: SharedThread) => JSON.stringify(thread.turns.map(turn => ({ ...turn, edits: turn.edits.map(({ path, before, after, state }) => ({ path, before, after, state })) })));
		let session: Session;
		if (previous && same && textOnly(same) === textOnly(doc)) {
			session = previous.session;
			const turns = session.turns.filter(turn => !turn.check).slice(-14);
			doc.turns.forEach((turn, i) => turn.edits.forEach((edit, j) => {
				const local = turns[i].edits[j];
				this.cloudVotes.delete(local);
				if (edit.vote) { this.cloudVotes.set(local, edit.vote); }
			}));
		} else {
			session = { id: generateUuid(), root: this.root, when: Date.now(), title: doc.title, turns: restoredTurns(doc, this.cloudVotes) };
			for (const turn of session.turns) {
				for (const edit of turn.edits) { if (edit.state === 'pending') { this.recovered.set(edit, 'checking'); } }
			}
			this.threads.unshift(session);
			this.cloudLink = undefined;
			this.mode = 'ask';
			this.select(session);
		}
		this.cloudDrafts.set(session.id, doc.draft);
		this.cloudLink = { session, origin, id: fork ? generateUuid() : point.id, rev: fork ? 0 : point.rev, plan: doc.plan, base: fork ? '' : JSON.stringify(this.localThread(session, doc.plan)) };
		this.rememberCloud();
		this.surfaces.forEach(surface => void surface.postMessage({ type: 'cloudDraft', id: session.id, text: doc.draft }));
		this.notifications.info('Cloud revision ' + point.rev + ' received. Review changes locally before applying them.');
	}

	private async pollCloud(label?: string): Promise<void> {
		const link = this.cloudLink;
		if (!link) { return; }
		const ready = () => this.cloudLink === link && this.current === link.session && this.trust.isWorkspaceTrusted() && !this.activeTask && !this.applying;
		if (this.cloudBusy || !ready()) { this.cloudTimer.schedule(); return; }
		this.cloudBusy = true;
		try {
			this.checkWorkspace();
			const head = link.rev ? await this.cloudCall<CloudPoint>({ action: 'syncRead', id: link.id, head: true }) : { rev: 0 };
			if (!ready()) { return; }
			if (!Number.isSafeInteger(head.rev) || head.rev < link.rev) { throw Error('Invalid remote revision. Reconnect to resume.'); }
			const doc = this.localThread(link.session, link.plan);
			const text = JSON.stringify(doc);
			let direction = syncDirection(text !== link.base, link.rev, head.rev);
			if (direction === 'conflict') {
				const pick = await this.quick.pick([
					{ label: 'Keep both as separate threads', id: 'fork' },
					{ label: 'Keep desktop as a new cloud revision', id: 'upload' },
					{ label: 'Open cloud in a new local thread', id: 'download' }
				], { title: 'Sync conflict · both versions changed', placeHolder: 'Previous cloud revisions remain in checkpoint history.' });
				if (!pick) { this.stopCloud(); this.publish(); this.notifications.warn('Sync paused. Both versions are unchanged.'); return; }
				if (!ready() || JSON.stringify(this.localThread(link.session, link.plan)) !== text) { return; }
				if (pick.id === 'fork') {
					link.id = generateUuid(); link.rev = 0; link.base = '';
					direction = 'upload';
				} else { direction = pick.id === 'download' ? 'download' : 'upload'; }
			}
			if (direction === 'download') {
				const point = await this.cloudCall<CloudPoint>({ action: 'syncRead', id: link.id, rev: head.rev });
				if (ready() && JSON.stringify(this.localThread(link.session, link.plan)) === text) {
					if (text !== link.base) { this.cloudLink = undefined; }
					this.receiveCloud(point, link.origin, false);
				}
			} else if (direction === 'upload' || label) {
				const saved = await this.cloudCall<CloudPoint>({ action: 'syncSave', id: link.id, rev: link.rev ? head.rev : 0, doc, label: label || 'Desktop sync' });
				if (this.cloudLink !== link) { return; }
				if (saved.id !== link.id || saved.rev !== (link.rev ? head.rev : 0) + 1) { throw Error('Checkpoint was not acknowledged.'); }
				link.rev = saved.rev;
				link.base = text;
				this.rememberCloud();
				if (label || saved.rev === 1) { this.notifications.info('Cloud checkpoint saved · r' + saved.rev); }
			}
			this.cloudError = '';
		} catch (error) {
			if (this.cloudLink === link && this.cloudError !== String(error)) {
				this.cloudError = String(error);
				this.notifications.warn('Cloud sync paused. Local edits are safe. ' + this.cloudError);
			}
		} finally {
			this.cloudBusy = false;
			if (this.cloudLink) { this.cloudTimer.schedule(); }
		}
	}

	private async openCloudAgent(): Promise<void> {
		await this.opener.open(URI.parse('https://github.com/0xaditya-sys/pascal.codes/actions/workflows/codenith-autonomous.yml'), { openExternal: true, allowContributedOpeners: false });
	}

	private async cloudEnvironments(): Promise<void> {
		const title = t("Cloud Environments");
		const picked = await this.quick.pick(cloudActions.map(([action, label, description]) => ({ action, label, description })), {
			title, placeHolder: t("Requires GitHub CLI (gh). Use Authorize GitHub CLI first.")
		});
		if (!picked) { return; }
		const { action, label } = picked;
		let repo = '', branch = '', secret = '', install = '';
		if (action === 'create' || action === 'clone' || action === 'set') {
			const value = await this.quick.input({ title: label, prompt: t("GitHub repository (owner/name)"),
				validateInput: async input => validRepository(input) ? undefined : t("Enter a GitHub repository as owner/name.") });
			if (!value) { return; }
			repo = value;
		}
		if (action === 'create' || action === 'clone') {
			const value = await this.quick.input({ title: label, prompt: t("Branch (leave empty for the default branch)"),
				validateInput: async input => !input || validBranch(input) ? undefined : t("Enter a valid branch name.") });
			if (value === undefined) { return; }
			branch = value;
		}
		if (action === 'set' || action === 'remove') {
			const value = await this.quick.input({ title: label, prompt: t("Secret name only. Never enter the value here."),
				validateInput: async input => validSecret(input) ? undefined : t("Use a variable name without the GITHUB_ prefix.") });
			if (!value) { return; }
			secret = value;
		}
		if (action === 'dependencies') {
			const value = await this.quick.pick(installs.map(command => ({ label: command })), { title: label });
			if (!value) { return; }
			install = value.label;
		}
		const args = cloudArgs(action, repo, branch, secret, install);
		const warning = action === 'set' ? t("This replaces any existing user secret of that name and changes its repository access. Only enter the value at the hidden GitHub CLI prompt. Restart the Codespace to apply it.")
			: action === 'remove' ? t("This removes the user secret from every repository it serves. Restart running Codespaces to clear old values.")
				: action === 'dependencies' || action === 'create' || action === 'terminal' || action === 'history'
					? t("Choose a trusted repository. Remote code can run and access its environment secrets. GitHub compute and storage charges may apply.")
					: picked.description;
		if (!(await this.dialogs.confirm({
			message: label, detail: [repo, branch, secret, install, warning].filter(Boolean).join('\n'), primaryButton: t("Continue")
		})).confirmed) { return; }
		const terminal = await this.terminals.createTerminal({
			cwd: this.paths.userHome({ preferLocal: true }),
			config: { name: 'Codenith · ' + label, executable: 'gh', args, env: { GH_HOST: 'github.com' }, ignoreConfigurationCwd: true, isTransient: true, isFeatureTerminal: true, waitOnExit: true }
		});
		this.switchMode(false);
		await this.terminals.revealTerminal(terminal);
	}

	private async openCloud(account = false): Promise<void> {
		const key = 'codenith.cloud.origin';
		const address = await this.quick.input({
			title: account ? t("Manage GitHub Account") : t("Open Cloud Workspace"),
			prompt: t("Enter your private Codenith Cloud URL. Files stay local until you import them."),
			value: this.storage.get(key, StorageScope.PROFILE, 'https://'),
			validateInput: async value => /^https:\/\/(?:[a-z0-9-]+\.)+chatgpt\.site\/?$/i.test(value.trim()) ? undefined : t("Enter an HTTPS workspace address ending in .chatgpt.site.")
		});
		if (!address) { return; }
		const origin = new URL(address.trim()).origin;
		if (await this.opener.open(URI.parse(origin).with({ fragment: account ? 'account' : '' }), { openExternal: true, allowContributedOpeners: false })) {
			this.storage.store(key, origin, StorageScope.PROFILE, StorageTarget.MACHINE);
		}
	}

	private async copyForWeb(): Promise<void> {
		this.checkWorkspace();
		const thread = this.current;
		const text = thread && webHandoff(thread.turns);
		if (!thread || !text || this.activeTask) {
			this.warn(t("Choose a thread with a completed reply first."));
			return;
		}
		const result = await this.dialogs.confirm({
			message: t("Copy this conversation for Codenith Web?"),
			detail: t("Up to six recent prompts and replies will go to your system clipboard. They may contain private code or secrets. Review the conversation before sharing it. Attachments, edit records and tool logs are excluded."),
			primaryButton: t("Copy for Web")
		});
		if (!result.confirmed || this.current !== thread || this.root !== thread.root || this.activeTask || webHandoff(thread.turns) !== text) { return; }
		this.checkWorkspace();
		await this.clipboard.writeText(text);
		this.notifications.info(t("Conversation copied. Paste it into Codenith Web."));
	}

	private stopSync(): void {
		this.syncTimer.cancel();
		this.sync?.controller.dispose(true);
		this.sync = undefined;
	}

	private async syncFiles(): Promise<void> {
		const sync = this.sync;
		if (!sync) { return; }
		const { root, controller, additions } = sync;
		const key = 'codenith.ssh.v1.' + root;
		const live = () => this.sync === sync && this.root === root && this.trust.isWorkspaceTrusted();
		try {
			this.checkWorkspace();
			const project = this.storage.getObject<SshProject>(key, StorageScope.PROFILE);
			if (!live() || project?.root !== root) { this.stopSync(); return; }
			if (this.applying) { return; }
			const folder = URI.file(root);
			const skip: string[] = [];
			for (const doc of this.models.getModels()) {
				const path = relativePath(folder, doc.uri);
				if (path && allowed(path) && this.textFiles.isDirty(doc.uri)) { skip.push(path); }
			}
			const result = await this.channel.call<SshSync>('ssh', { ssh: 'sync', project, additions, skip }, controller.token);
			if (!live()) { return; }
			let received = 0;
			for (const { path, before, after, digest } of result.pulls) {
				if (!live() || this.applying) { break; }
				const uri = URI.joinPath(folder, path);
				if (this.textFiles.isDirty(uri)) { continue; }
				const check = await this.channel.call<{ text: string | null }>('check', { root, path }, controller.token);
				if (check.text !== before || !live() || this.textFiles.isDirty(uri)) { continue; }
				if (before === null) {
					await this.fileService.createFile(uri, VSBuffer.fromString(after), { overwrite: false });
				} else {
					const disk = await this.fileService.readFile(uri);
					if (!disk.value.equals(VSBuffer.fromString(before)) || !live() || this.applying || this.textFiles.isDirty(uri)) { continue; }
					await this.fileService.writeFile(uri, VSBuffer.fromString(after), {
						mtime: disk.mtime, etag: disk.etag, atomic: { postfix: '.' + generateUuid() }
					});
				}
				result.updated[path] = digest;
				received++;
			}
			if (!live()) { return; }
			const latest = this.storage.getObject<SshProject>(key, StorageScope.PROFILE);
			if (!latest || project.host !== latest.host || project.directory !== latest.directory) { this.stopSync(); return; }
			if (Object.keys(result.updated).length) {
				this.storage.store(key, { ...latest, base: { ...latest.base, ...result.updated } }, StorageScope.PROFILE, StorageTarget.MACHINE);
			}
			if (result.conflicts.length && result.conflicts.join('\n') !== sync.conflicts.join('\n')) {
				this.notifications.warn(t("SSH sync skipped changed, excluded or missing files. Stop sync and review them. {0}", result.conflicts.slice(0, 5).join(', ')));
			}
			sync.conflicts = result.conflicts;
			sync.status = t("SSH sync · {0} ↑ {1} ↓ · {2} skipped", result.sent, received, result.conflicts.length + skip.length);
		} catch (error) {
			if (this.sync === sync) {
				this.stopSync();
				this.notifications.error(t("SSH sync stopped. {0}", error.message));
			}
		} finally {
			if (this.sync === sync) { this.syncTimer.schedule(); }
			this.publish();
		}
	}

	private async sshProjects(): Promise<void> {
		const root = this.root;
		const key = 'codenith.ssh.v1.' + root;
		const project = this.storage.getObject<SshProject>(key, StorageScope.PROFILE);
		const options = [{ label: t("Open SSH Project…"), description: t("New local working copy"), action: 'open' }];
		if (project && project.root === root) {
			const description = project.host + ' · ' + project.directory;
			options.unshift({ label: t("Open Remote Terminal…"), description, action: 'terminal' });
			if (this.sync) {
				options.unshift({ label: t("Stop Continuous Sync"), description: this.sync.status, action: 'stop' });
			} else {
				options.unshift({ label: t("Review SSH File…"), description, action: 'review' },
					{ label: t("Start Continuous Sync…"), description: t("Linked files only"), action: 'sync' },
					{ label: t("Sync Including New Files…"), description: t("Include eligible new files on both sides"), action: 'additions' });
			}
		}
		const picked = await this.quick.pick(options, { title: t("SSH Projects") });
		if (!picked) { return; }
		if (picked.action === 'open') {
			const host = await this.quick.input({
				title: t("Open SSH Project…"), prompt: t("Enter a trusted OpenSSH alias or user@host. Configure keys and verify the host in your terminal first."),
				validateInput: async value => validHost(value) ? undefined : t("Use an SSH alias or user@host without options.")
			});
			if (!host) { return; }
			const directory = await this.quick.input({
				title: host, prompt: t("Absolute project directory on the server, for example /srv/myproject"),
				validateInput: async value => validDirectory(value) ? undefined : t("Enter an absolute directory without a trailing slash.")
			});
			if (!directory) { return; }
			if (!(await this.dialogs.confirm({
				message: t("Open a working copy from {0}?", host),
				detail: t("Remote folder: {0}\\n\\nCodenith uses OpenSSH and Python 3 to copy eligible text files to a new folder in your home directory. The files remain there until you delete them. Uploads and remote terminals require separate approval.", directory),
				primaryButton: t("Download and Open")
			})).confirmed) { return; }
			this.notifications.info(t("Downloading SSH project from {0}…", host));
			const opened = await this.channel.call<SshProject>('ssh', { ssh: 'open', target: { host, directory } });
			this.storage.store('codenith.ssh.v1.' + opened.root, opened, StorageScope.PROFILE, StorageTarget.MACHINE);
			await this.storage.flush();
			await this.commands.executeCommand('vscode.openFolder', URI.file(opened.root), { forceNewWindow: true });
			return;
		}
		if (!project || root !== this.root) { return; }
		this.checkWorkspace();
		if (picked.action === 'stop') {
			this.stopSync();
			this.publish();
			this.notifications.info(t("Continuous SSH sync stopped."));
			return;
		}
		const destination = project.host + ':' + project.directory;
		if (picked.action === 'terminal') {
			if (!(await this.dialogs.confirm({
				message: t("Start an interactive remote shell?"),
				detail: t("Destination: {0}\\n\\nCommands run on this server as your SSH user. Local edits must be synced before the server can see them.", destination),
				primaryButton: t("Open Remote Terminal")
			})).confirmed || root !== this.root) { return; }
			this.checkWorkspace();
			const terminal = await this.terminals.createTerminal({
				cwd: this.paths.userHome({ preferLocal: true }),
				config: { name: 'SSH · ' + project.host, executable: 'ssh', args: sshArgs(project, true), ignoreConfigurationCwd: true, isTransient: true, isFeatureTerminal: true }
			});
			this.switchMode(false);
			await this.terminals.revealTerminal(terminal);
			return;
		}
		if (picked.action === 'sync' || picked.action === 'additions') {
			const additions = picked.action === 'additions';
			if (!(await this.dialogs.confirm({
				message: additions ? t("Automatically sync saved files including new files?") : t("Automatically sync saved changes to linked files?"),
				detail: t("Local: {0}\\nRemote: {1}\\n\\nEvery 15 seconds, saved changes can overwrite the other copy without another prompt. Both sides must be trusted. Deletions and conflicts are skipped. Stops when you switch projects or close this window.", root, destination),
				primaryButton: t("Start Continuous Sync")
			})).confirmed || root !== this.root || this.sync) { return; }
			this.checkWorkspace();
			this.sync = { root, controller: new CancellationTokenSource(), additions, status: t("Connecting…"), conflicts: [] };
			this.publish();
			await this.syncFiles();
			return;
		}
		if (this.sync) { return; }
		const files = await this.channel.call<string[]>('list', { root });
		const choice = await this.quick.pick(files.map(label => ({ label })), { title: t("Review SSH File…"), placeHolder: project.host + ' · ' + project.directory });
		if (!choice || root !== this.root) { return; }
		const path = choice.label;
		const validate = () => {
			this.checkWorkspace();
			if (root !== this.root || this.activeTask || this.applying || this.textFiles.isDirty(URI.joinPath(URI.file(root), path))) {
				throw Error(t("Save the file and finish the current task before reviewing SSH changes."));
			}
		};
		validate();
		const remotePath = project.host + ':' + project.directory + '/' + path;
		if (!(await this.dialogs.confirm({
			message: t("Compare the saved local file with the SSH server?"), detail: remotePath, primaryButton: t("Compare")
		})).confirmed) { return; }
		validate();
		const review = await this.channel.call<SshReview>('ssh', { ssh: 'inspect', project, path });
		validate();
		const remember = (digest: string) => {
			const latest = this.storage.getObject<SshProject>(key, StorageScope.PROFILE);
			if (latest && latest.host === project.host && latest.directory === project.directory) {
				this.storage.store(key, { ...latest, base: { ...latest.base, [path]: digest } }, StorageScope.PROFILE, StorageTarget.MACHINE);
			}
		};
		if (review.local === review.remote) {
			remember(review.digest);
			this.notifications.info(t("The local and remote files match."));
			return;
		}
		if (review.conflict) {
			if (review.remote === null) { throw Error(t("This remote file was removed or excluded. Upload blocked.")); }
			const edit: Edit = { path, before: review.local, after: review.remote, state: 'pending' };
			const title = t("SSH changes · {0}", path);
			const session: Session = { id: generateUuid(), title, when: Date.now(), root, turns: [] };
			this.select();
			this.mode = 'agent';
			const controller = this.begin(session, {
				prompt: title, steps: [], edits: [edit], mode: 'agent',
				answer: t("The remote file changed. Upload blocked. Review the server version against your local file before applying. Save and compare matching copies again to resume uploads.")
			});
			this.finish(controller);
			this.switchMode(true);
			return;
		}
		await this.review({ path, before: review.remote, after: review.local, state: 'pending' });
		this.notifications.prompt(Severity.Info, t("Review the SSH diff. The server version is on the left and your saved copy is on the right."), [{
			label: t("Upload Reviewed File…"),
			run: async () => {
				try {
					validate();
					if (!(await this.dialogs.confirm({
						message: review.remote === null ? t("Create this remote file?") : t("Replace this remote file with the reviewed copy?"),
						detail: remotePath, primaryButton: t("Upload File")
					})).confirmed) { return; }
					validate();
					const digest = await this.channel.call<string>('ssh', { ssh: 'upload', project, path, expected: review.digest });
					remember(digest);
					this.notifications.info(t("Uploaded {0} to {1}.", path, project.host));
				} catch (error) { this.notifications.error(error); }
			}
		}]);
	}

	private async chooseRoot(): Promise<void> {
		const options = this.roots.map(folder => ({ label: folder.name, description: folder.uri.fsPath, folder }));
		const open = { label: t("Open Folder…"), description: '', folder: undefined };
		const picked = await this.quick.pick([...options, open], { title: t("Choose Workspace") });
		if (!picked) { return; }
		if (!picked.folder) { await this.commands.executeCommand('workbench.action.files.openFolder'); return; }
		this.root = picked.folder.uri.fsPath;
		this.select();
	}

	/** The main process owns the ledger shared by every desktop window. */
	private async cloudBudget(): Promise<void> {
		const model = this.model;
		const update = (change: BudgetChange) => this.channel.call<Budget>('budget', change);
		const state = await update({ budget: 'read' });
		const current = state.rates.find(rate => sameRate(rate, model));
		const summary = state.limit === null ? t("Off · Recorded USD {0}", dollars(state.spent)) :
			t("USD {0} of {1} used or reserved", dollars(state.spent), dollars(state.limit));
		const options = [
			{ label: t("Set Spending Limit"), id: 'set', description: t("USD across desktop windows") },
			{ label: t("Reset Recorded Spend"), id: 'reset', description: dollars(state.spent) }
		];
		if (model.provider !== 'local' && model.provider !== 'ollama') {
			options.push({ label: t("Set model prices"), id: 'rate', description: t("Estimate cost without changing the spending limit") });
		}
		if (state.limit !== null) { options.push({ label: t("Disable Spending Limit"), id: 'disable', description: '' }); }
		const action = await this.quick.pick(options, { title: t("Cloud Budget"), placeHolder: summary });
		if (!action || this.model !== model) { return; }
		if (action.id === 'disable' || action.id === 'reset') {
			const ok = await this.dialogs.confirm({
				message: action.id === 'disable' ? t("Remove the spending limit for all windows?") : t("Reset the recorded spend for all windows?"),
				detail: summary, primaryButton: action.label
			});
			if (ok.confirmed) { await update({ budget: action.id }); }
			return;
		}
		const price = async (title: string, initial?: number, zero = false) => {
			const value = await this.quick.input({
				title, value: initial === undefined ? '' : dollars(initial),
				prompt: zero ? t("Total allowance in USD. Enter 0 to block all cloud requests.") : t("USD per million tokens. Use the highest applicable rate for this model."),
				validateInput: async value => (micros(value) ?? -1) >= (zero ? 0 : 1) ? undefined : t("Use a valid amount with up to six decimal places.")
			});
			return value === undefined ? undefined : micros(value);
		};
		const limit = action.id === 'rate' ? state.limit ?? 0 : await price(t("Desktop Cloud Budget"), state.limit ?? undefined, true);
		if (limit === undefined) { return; }
		let rate: Tariff | undefined;
		if ((limit || action.id === 'rate') && model.provider !== 'local' && model.provider !== 'ollama') {
			const input = await price(t("{0} · Input Rate", model.name), current?.input);
			if (!input) { return; }
			const output = await price(t("{0} · Output Rate", model.name), current?.output);
			if (!output) { return; }
			rate = { provider: model.provider, name: model.name, endpoint: model.endpoint, input, output };
			if (action.id === 'rate') {
				if (this.model === model && (await this.dialogs.confirm({
					message: t("Save these model prices?"),
					detail: t("{0} · USD {1} input and {2} output per million tokens.", model.name, dollars(input), dollars(output))
				})).confirmed) { await update({ budget: 'rate', rate }); }
				return;
			}
		}
		if (this.model !== model) { return; }
		const rates = rate ? t("{0} · USD {1} input and {2} output per million tokens.", model.name, dollars(rate.input), dollars(rate.output)) :
			t("Models without configured rates will be blocked. Select a cloud model and set its rates here.");
		const approved = await this.dialogs.confirm({
			message: t("Set a desktop spending limit of USD {0}?", dollars(limit)),
			detail: t("{0}\n{1}\n\nThis local estimate uses your rates. Provider invoices may differ. Requests reserve input and up to 2,048 output tokens. Images are blocked. Missing usage keeps the reserve. The balance persists until reset.", summary, rates),
			primaryButton: t("Save Budget")
		});
		if (approved.confirmed) {
			const saved = await update({ budget: 'set', limit, rate });
			this.warn(t("USD {0} of {1} used or reserved", dollars(saved.spent), dollars(limit)));
		}
	}

	private async importPreferences(text?: string): Promise<void> {
		if (typeof text !== 'string' || text.length > 1048576) { return; }
		const errors: ParseError[] = [];
		const settings = editorPreferences(parse(text.replace(/^\uFEFF/, ''), errors, { allowTrailingComma: true }));
		if (errors.length || !settings.length) { this.warn(t("Choose a valid settings.json with supported editor or display preferences.")); return; }
		const choices = settings.map(item => ({ ...item, description: JSON.stringify(item.value) }));
		const picked = await this.quick.pick(choices, { canPickMany: true, title: t("Select settings to apply to your user profile") });
		if (!picked?.length) { return; }
		const detail = picked.map(item => item.label + ' = ' + item.description).join('\n');
		if (!(await this.dialogs.confirm({ message: t("Apply {0} user settings?", picked.length), detail })).confirmed) { return; }
		const applied: string[] = [];
		try {
			for (const item of picked) {
				await this.configuration.updateValue(item.label, item.value, ConfigurationTarget.USER);
				applied.push(item.label);
			}
		} finally {
			this.notifications.info(t("Applied {0} of {1} user settings.", applied.length, picked.length));
		}
	}

	private async preference(key?: string): Promise<void> {
		switch (key) {
			case 'provider': return this.configure();
			case 'controls': case 'custom': case 'installed': case 'auto': case 'tab': case 'budget': case 'limit': case 'forget': return this.configure(key);
			case 'folder': await this.commands.executeCommand('workbench.action.files.openFolder'); return;
			case 'trust': this.switchMode(false); await this.commands.executeCommand('workbench.trust.manage'); return;
		}
		const command = new Map([
			['keys', 'workbench.action.openGlobalKeybindings'], ['editor', 'workbench.action.openSettings'],
			['theme', 'workbench.action.selectTheme'], ['layout', 'workbench.action.customizeLayout'],
			['extensions', 'workbench.extensions.action.installVSIX']
		]).get(key ?? '');
		if (command) {
			this.switchMode(false);
			await this.commands.executeCommand(command);
		}
	}

	private tuningKey(model: Model): string {
		return 'codenith.tuning.' + JSON.stringify([model.provider, model.endpoint, model.name]);
	}

	private tuning(model: Model): ModelOptions {
		return modelOptions(this.storage.getObject<ModelOptions>(this.tuningKey(model), StorageScope.PROFILE));
	}

	private async resolveModel(model: Model): Promise<Model> {
		return { ...await withCredentials(model, key => this.secrets.get(key)), options: this.tuning(model) };
	}

	private modelSummary(): string {
		const model = this.model;
		if (model.provider === 'local') { return t("Select a model first."); }
		const settings = this.tuning(model);
		const parts = [model.provider + ' / ' + model.name];
		if (model.provider === 'custom' && chatEndpoint(model.endpoint)) { parts.push(new URL(model.endpoint!).host); }
		if (settings.context) { parts.push(t("{0} tokens", settings.context)); }
		if (settings.effort) { parts.push(t("Reasoning · {0}", settings.effort)); }
		if (settings.specialty) { parts.push(settings.specialty); }
		if (settings.textOnly) { parts.push(t("Text only")); }
		return parts.join(' · ');
	}

	private async modelControls(): Promise<void> {
		const model = this.model;
		if (model.provider === 'local') { this.warn(t("Select a model first.")); return; }
		const tab = this.tabModel();
		const targets = [model, ...(tab.name === model.name ? [] : [tab]), ...(this.autoRoutes ?? []).filter(item => item.provider !== model.provider)];
		const target = targets.length === 1 ? model : (await this.quick.pick(targets.map(item => ({
			label: item.name, description: item.provider + (item === tab ? ' · Tab' : ''), item
		})), { title: t("Model Controls") }))?.item;
		if (!target) { return; }
		const options = this.tuning(target);
		const title = target.provider + ' / ' + target.name;
		const defaultLabel = t("Provider default");
		const choices = [
			{ id: 'context', label: t("Context window"), description: options.context ? t("{0} tokens", options.context) : defaultLabel },
			{ id: 'images', label: t("Image input"), description: options.textOnly ? t("Text only") : defaultLabel }
		];
		if ((target.provider === 'openai' || target.provider === 'custom') && target !== tab) {
			choices.push({ id: 'effort', label: t("Reasoning effort"), description: options.effort ?? defaultLabel });
		}
		if (target.provider !== 'custom' && target.provider !== 'ollama' && target !== tab) {
			choices.push({ id: 'specialty', label: t("Auto routing preference"), description: options.specialty ?? t("Balanced") });
		}
		choices.push({ id: 'reset', label: t("Reset model controls"), description: '' });
		const choice = await this.quick.pick(choices, { title });
		if (!choice) { return; }
		if (choice.id === 'context') {
			const value = await this.quick.input({
				title, value: options.context?.toString() ?? '',
				prompt: t("Enter 2048–2000000 tokens or clear to reset. Uses a conservative byte estimate and blocks oversized requests."),
				validateInput: async input => !input || (/^\d+$/.test(input) && modelOptions({ context: Number(input) }).context) ? undefined : t("Enter 2048–2000000 tokens.")
			});
			if (value === undefined) { return; }
			options.context = value ? Number(value) : undefined;
		} else if (choice.id === 'images') {
			const item = await this.quick.pick([{ label: defaultLabel, textOnly: false }, { label: t("Text only"), textOnly: true }], { title });
			if (!item) { return; }
			options.textOnly = item.textOnly;
		} else if (choice.id === 'effort') {
			const item = await this.quick.pick([
				{ label: defaultLabel, effort: undefined }, { label: t("Low"), effort: 'low' as const },
				{ label: t("Medium"), effort: 'medium' as const }, { label: t("High"), effort: 'high' as const }
			], { title, placeHolder: t("Only enable this on models that support reasoning_effort.") });
			if (!item) { return; }
			options.effort = item.effort;
		} else if (choice.id === 'specialty') {
			const item = await this.quick.pick([
				{ label: t("Balanced"), role: undefined }, { label: t("Prefer for speed"), role: 'speed' as const },
				{ label: t("Prefer for quality"), role: 'quality' as const }
			], { title });
			if (!item) { return; }
			options.specialty = item.role;
		}
		if (this.running || this.delegates.size || this.model !== model) { return; }
		this.completion?.cancel();
		if (choice.id === 'reset') { this.storage.remove(this.tuningKey(target), StorageScope.PROFILE); }
		else { this.storage.store(this.tuningKey(target), options, StorageScope.PROFILE, StorageTarget.MACHINE); }
		this.publish();
	}

	private async customModel(): Promise<Model | undefined> {
		const previous = this.storage.getObject<Model>('codenith.customProfile', StorageScope.PROFILE);
		const endpoint = chatEndpoint((await this.quick.input({
			title: t("Custom chat endpoint"), value: previous?.endpoint ?? 'http://127.0.0.1:1234/v1/chat/completions',
			prompt: t("Full HTTPS URL ending in /chat/completions. HTTP is limited to loopback. No credentials or query strings."),
			validateInput: async value => chatEndpoint(value.trim()) ? undefined : t("Enter a valid chat completions endpoint.")
		}))?.trim());
		if (!endpoint) { return; }
		const name = (await this.quick.input({ title: t("Model ID"), value: previous?.endpoint === endpoint ? previous.name : '',
			validateInput: async input => input.trim() && input.length <= 200 ? undefined : t("Enter a model ID of up to 200 characters.")
		}))?.trim();
		if (!name) { return; }
		const secret = 'codenith.custom.' + endpoint;
		const saved = await this.secrets.get(secret);
		const key = await this.quick.input({
			title: t("API key for {0}", new URL(endpoint).host), password: true,
			prompt: saved ? t("Leave blank to keep the saved key.") : endpoint.startsWith('http://') ? t("Optional for a local server.") : t("Stored with the editor’s SecretStorage service.")
		});
		if (key === undefined || (!key.trim() && !saved && endpoint.startsWith('https:'))) { return; }
		if (!(await this.dialogs.confirm({
			message: t("Use {0} for this model?", endpoint),
			detail: t("This endpoint will receive prompts, conversation, code and attachments for {0}. It stays outside Auto routing. Changing endpoints removes the previous custom key.", name)
		})).confirmed || this.running || this.delegates.size) { return; }
		if (key.trim()) { await this.secrets.set(secret, key.trim()); }
		if (previous?.endpoint && previous.endpoint !== endpoint) { await this.secrets.delete('codenith.custom.' + previous.endpoint); }
		const model: Model = { name, provider: 'custom', endpoint };
		this.storage.store('codenith.customProfile', model, StorageScope.PROFILE, StorageTarget.MACHINE);
		return model;
	}

	private async configure(section?: 'controls' | 'custom' | 'installed' | 'auto' | 'tab' | 'budget' | 'limit' | 'forget'): Promise<void> {
		if (this.running || this.delegates.size) { this.warn(t("Wait for the current request or stop it first.")); return; }
		const choices = [
			{ label: t("Local Tools"), description: t("Offline commands, no AI"), id: 'local' },
			...providers.map(provider => ({
				label: provider.label, id: provider.id,
				description: this.storage.get('codenith.lastModel.' + provider.id, StorageScope.PROFILE) ??
					(provider.secret ? t("Use an API key") : t("Local server on port 11434"))
			})),
			{ label: t("Custom chat endpoint"), description: t("OpenAI-compatible servers"), id: 'custom' },
			{ label: t("Installed Ollama models"), description: '127.0.0.1:11434', id: 'installed' },
			{ label: t("Model Controls"), description: this.modelSummary(), id: 'controls' },
			{ label: t("Auto Routing"), description: t("Choose connected models for this window"), id: 'auto' },
			{ label: t("Fast Tab Model"), description: this.tabName ?? t("Use the selected provider"), id: 'tab' },
			{ label: t("Cloud Budget"), description: t("Spending and model rates"), id: 'budget' },
			{ label: t("Model Request Limit"), description: t("{0} per task", this.maxCalls), id: 'limit' },
			{ label: t("Remove Provider Key"), description: '', id: 'forget' }
		];
		const picked = section ? choices.find(choice => choice.id === section) : await this.quick.pick(choices, { title: t("Codenith Provider") });
		if (!picked || this.running || this.delegates.size) { return; }
		if (picked.id === 'controls') { await this.modelControls(); return; }
		if (picked.id === 'auto') {
			if (this.model.provider === 'local' || this.model.provider === 'ollama' || this.model.provider === 'custom') { this.warn(t("Connect a cloud provider first.")); return; }
			const options = [];
			for (const provider of providers) {
				const name = this.storage.get('codenith.lastModel.' + provider.id, StorageScope.PROFILE);
				if (provider.secret && name && await this.secrets.get(provider.secret)) {
					options.push({ label: provider.label, description: name, model: { name, provider: provider.id } });
				}
			}
			if (!options.length) { this.warn(t("Connect a cloud model first.")); return; }
			const selected = await this.quick.pick(options, { canPickMany: true, title: t("Auto · Select providers that may receive prompts and project context") });
			if (!selected?.length || this.running || this.delegates.size) { return; }
			const policy = await this.quick.pick([
				{ label: t("Adaptive"), description: t("Prefer quality on large prompts and images, speed otherwise"), strategy: undefined },
				{ label: t("Prioritize speed"), strategy: 'speed' as const },
				{ label: t("Prioritize quality"), strategy: 'quality' as const }
			], { title: t("Auto routing preference") });
			if (!policy) { return; }
			if (!(await this.dialogs.confirm({
				message: t("Allow model routing and fallback in this window?"),
				detail: t("Any selected provider may receive your code and images. Retries count separately. Tab stays on {0}. Select a single provider from the main menu to pin it.", this.tabModel().name) + '\n' + selected.map(s => s.label + ' / ' + s.description).join('\n')
			})).confirmed || this.running || this.delegates.size) { return; }
			this.strategy = policy.strategy;
			this.autoRoutes = selected.map(s => s.model);
			this.automaticTools = false;
			this.publish();
			return;
		}
		if (picked.id === 'tab') {
			if (this.model.provider === 'local') { this.warn(t("Select a provider or Ollama first.")); return; }
			const name = (await this.quick.input({ title: t("Fast Tab Model · {0}", this.model.provider), value: this.tabName ?? this.model.name,
				prompt: t("Use a low-latency JSON model on this provider. Clear to restore standard completions.") }))?.trim();
			if (name === undefined) { return; }
			this.tabName = name || undefined;
			this.storage.store(this.tabKey(), this.tabName, StorageScope.WORKSPACE, StorageTarget.MACHINE);
			this.automatic = false;
			this.storage.remove(autoKey, StorageScope.WORKSPACE);
			this.completion?.cancel();
			this.publish();
			return;
		}
		if (picked.id === 'budget') { await this.cloudBudget(); return; }
		if (picked.id === 'limit') {
			const input = await this.quick.input({
				title: t("Model Request Limit"), value: String(this.maxCalls),
				prompt: t("1–12 chat requests per task or worker. Each worker gets its own allowance."),
				validateInput: async value => validRequestLimit(Number(value)) ? undefined : t("Choose a request limit from 1 to 12.")
			});
			if (!validRequestLimit(Number(input)) || this.running || this.delegates.size) { return; }
			this.maxCalls = Number(input);
			this.storage.store(limitKey, this.maxCalls, StorageScope.WORKSPACE, StorageTarget.MACHINE);
			this.publish();
			return;
		}
		if (picked.id === 'forget') {
			const options: { label: string; id: string; secret: string }[] = providers.flatMap(provider => provider.secret ? [{ label: provider.label, id: provider.id, secret: provider.secret }] : []);
			const custom = this.storage.getObject<Model>('codenith.customProfile', StorageScope.PROFILE);
			if (custom?.endpoint) { options.push({ label: t("Custom chat endpoint"), id: 'custom', secret: 'codenith.custom.' + custom.endpoint }); }
			const remove = await this.quick.pick(options, { title: t("Remove Provider Key") });
			if (!remove || this.running || this.delegates.size) { return; }
			await this.secrets.delete(remove.secret);
			if (remove.id === 'custom') { this.storage.remove('codenith.customProfile', StorageScope.PROFILE); }
			this.autoRoutes = undefined;
			this.publish();
			if (this.model.provider !== remove.id) { return; }
			this.model = local();
		} else if (picked.id === 'custom') {
			const model = await this.customModel();
			if (!model || this.running || this.delegates.size) { return; }
			this.model = model;
		} else if (picked.id === 'installed') {
			const names = await this.channel.call<string[]>('ollamaModels', {}).catch(() => []);
			if (!names.length) { this.warn(t("No local models found. Start Ollama and install a model, or enter its ID manually.")); return; }
			const item = await this.quick.pick(names.map(name => ({ label: name })), { title: t("Installed Ollama models") });
			if (!item || this.running || this.delegates.size) { return; }
			this.model = { provider: 'ollama', name: item.label };
			this.storage.store('codenith.lastModel.ollama', item.label, StorageScope.PROFILE, StorageTarget.MACHINE);
		} else if (picked.id === 'local') {
			this.model = local();
		} else {
			const provider = providers.find(item => item.id === picked.id);
			if (!provider) { return; }
			const last = 'codenith.lastModel.' + provider.id;
			const name = (await this.quick.input({
				title: t("Model ID"),
				value: provider.id === this.model.provider ? this.model.name : this.storage.get(last, StorageScope.PROFILE, provider.example),
				prompt: provider.secret ? t("{0} receives prompts, recent conversation, file names, relevant code and attachments. API charges may apply.", provider.label) : t("Enter a JSON-capable, installed Ollama model.")
			}))?.trim();
			if (!name || this.running || this.delegates.size) { return; }
			if (provider.secret) {
				const saved = await this.secrets.get(provider.secret);
				const key = await this.quick.input({
					password: true, title: t("{0} API Key", provider.label),
					prompt: saved ? t("Leave blank to keep the saved key.") : t("Stored with the editor’s SecretStorage service.")
				});
				if (key === undefined || (!key.trim() && !saved) || this.running || this.delegates.size) { return; }
				if (key.trim()) { await this.secrets.set(provider.secret, key.trim()); }
			}
			this.model = { provider: provider.id, name };
			this.storage.store(last, name, StorageScope.PROFILE, StorageTarget.MACHINE);
		}
		this.completion?.cancel();
		this.automaticTools = false;
		this.skill = undefined;
		this.autoRoutes = undefined;
		this.tabName = this.storage.get(this.tabKey(), StorageScope.WORKSPACE);
		this.storage.store(modelKey, this.model, StorageScope.PROFILE, StorageTarget.MACHINE);
		this.automatic = false;
		this.storage.remove(autoKey, StorageScope.WORKSPACE);
		this.publish();
	}

	/** Workspace snapshots are reviewed before installation. File edits require a fresh install. */
	private get applyHook(): string | undefined {
		return this.storage.get('codenith.beforeApply.' + this.root, StorageScope.WORKSPACE);
	}

	private async pickSkill(): Promise<void> {
		const root = this.root;
		const thread = this.current;
		const active = () => root === this.root && thread === this.current && this.trust.isWorkspaceTrusted() && !this.activeTask && !this.applying;
		if (!active()) { return; }
		const key = 'codenith.skills.v1.' + root;
		const saved = this.storage.get(key, StorageScope.WORKSPACE, '[]');
		const library = loadLibrary(saved);
		const choices: { label: string; description?: string; skill?: Skill; command?: PluginCommand; action?: string }[] = [
			{ label: t("Review Changes"), skill: { name: t("Review Changes"), instructions: 'Review the requested code for regressions. Give findings with file names and test recommendations. Do not propose edits.', tools: [] } },
			{ label: t("Add Regression Tests"), skill: { name: t("Add Regression Tests"), instructions: 'Identify an uncovered behavior, follow existing test conventions and propose focused regression tests. Explain how to run them.' } }
		];
		for (const { plugin, enabled, custom } of library) {
			if (!enabled) { continue; }
			for (const command of plugin.commands ?? []) {
				choices.push({ label: command.name, description: t("Run WebAssembly · {0}", plugin.name), command });
			}
			for (const skill of plugin.skills) {
				choices.push({ label: skill.name, description: custom ? t("My Skills") : plugin.name, skill });
			}
		}
		choices.push({ label: t("Create Skill"), action: 'new' }, { label: t("Install Plugin from Project"), action: 'install' });
		choices.push({ label: t("Before Apply Hook"), description: this.applyHook ?? t("Off"), action: 'hook' });
		if (library.length) { choices.push({ label: t("Manage Skills and Plugins"), action: 'manage' }); }
		const choice = await this.quick.pick(choices, { title: t("Skills and Plugins"), matchOnDescription: true });
		if (!choice || !active()) { return; }
		if (choice.action === 'hook') {
			const setting = 'codenith.beforeApply.' + root;
			const before = this.applyHook;
			const options = [
				{ label: t("Off"), description: t("Apply without a project check"), command: undefined },
				...checks.map(command => ({ label: command, description: checkImage(command), command }))
			];
			const picked = await this.quick.pick(options, {
				title: t("Before Apply Hook · {0}", root),
				placeHolder: t("Require a passing offline Docker check for each file. You approve each run.")
			});
			if (!picked || !active() || this.applyHook !== before) { return; }
			if (picked.command) { this.storage.store(setting, picked.command, StorageScope.WORKSPACE, StorageTarget.MACHINE); }
			else { this.storage.remove(setting, StorageScope.WORKSPACE); }
			this.warn(t("Before Apply Hook · {0}", picked.command ?? t("Off")));
			return;
		}
		if (choice.command) {
			const current = () => active() && saved === this.storage.get(key, StorageScope.WORKSPACE, '[]');
			if (this.extra.size >= 8) { this.warn(t("Choose up to eight files")); return; }
			const input = await this.quick.input({
				title: choice.label, prompt: t("Enter only the text to give this plugin (up to 4,000 UTF-8 bytes)."),
				validateInput: async value => new TextEncoder().encode(value).length <= 4000 ? undefined : t("Input exceeds 4,000 UTF-8 bytes.")
			});
			if (!current() || input === undefined) { return; }
			const confirmed = await this.dialogs.confirm({
				message: t("Run {0}?", choice.label),
				detail: t("{0}\nThis runs third-party WebAssembly on the supplied text only.\n\n{1}", choice.description ?? '', input),
				primaryButton: t("Run Plugin")
			});
			if (!confirmed.confirmed || !current()) { return; }
			const text = await this.channel.call<string>('runPlugin', { wasm: choice.command.wasm, input });
			if (!current()) { return; }
			if (!text) { this.warn(t("The plugin returned no text.")); return; }
			const attach = await this.dialogs.confirm({
				message: t("Attach plugin output to your next prompt?"),
				detail: text, primaryButton: t("Attach Result")
			});
			if (current() && attach.confirmed && this.extra.size < 8) {
				const name = t("Plugin · {0}", choice.label);
				this.extra.set(name, { kind: 'plugin', name, text });
				this.publish();
			}
			return;
		}
		if (choice.skill) {
			if (this.model.provider === 'local') { this.warn(t("Select a connected model to use a skill.")); return; }
			this.skill = choice.skill;
			this.publish();
			return;
		}
		if (choice.action === 'manage') {
			const picked = await this.quick.pick(library.map(entry => ({ label: entry.plugin.name, description: entry.enabled ? t("Enabled") : t("Disabled"), entry })), { title: t("Manage Skills and Plugins") });
			if (!picked || !active()) { return; }
			const entry = picked.entry;
			const change = await this.quick.pick([{ label: entry.enabled ? t("Disable") : t("Enable"), remove: false }, { label: t("Uninstall"), remove: true }], { title: entry.plugin.name });
			if (!change || !active()) { return; }
			if (change.remove) { library.splice(library.indexOf(entry), 1); }
			else { entry.enabled = !entry.enabled; }
			this.skill = undefined;
		} else {
			let plugin: SkillPlugin;
			if (choice.action === 'new') {
				const name = (await this.quick.input({ title: t("Skill Name"), prompt: t("Use up to 60 letters, numbers, spaces, dots, underscores or hyphens.") }))?.trim();
				if (!name || !active()) { return; }
				const instructions = (await this.quick.input({ title: t("Skill Instructions"), prompt: t("Describe the reusable workflow in up to 4,000 characters.") }))?.trim();
				if (!instructions || !active()) { return; }
				plugin = readPlugin(JSON.stringify({ name, skills: [{ name, instructions }] }));
			} else {
				const paths = await this.channel.call<string[]>('list', { root });
				const files = paths.filter(path => path.endsWith('.codenith.json'));
				if (!files.length) { this.warn(t("Add a .codenith.json plugin file to the project first.")); return; }
				const file = await this.quick.pick(files.map(label => ({ label })), { title: t("Install Plugin from Project") });
				if (!file || !active()) { return; }
				const data = await this.channel.call<{ text: string | null }>('check', { root, path: file.label });
				plugin = readPlugin(data.text ?? '');
			}
			const index = library.findIndex(entry => entry.plugin.name.toLowerCase() === plugin.name.toLowerCase());
			if (index < 0 && library.length >= 32) { this.warn(t("Remove an entry before installing more skills or plugins.")); return; }
			if (!active() || !(await this.dialogs.confirm({
				message: index < 0 ? t("Install {0} for this project?", plugin.name) : t("Replace {0} for this project?", plugin.name),
				detail: t("Review these instructions. Selecting a skill shares its instructions with the model. Tool calls still require approval.\n\n{0}", JSON.stringify(plugin, (key, value) => key === 'wasm' ? t("Executable WebAssembly · runs only after confirmation") : value, 2)),
				primaryButton: t("Install")
			})).confirmed) { return; }
			const entry = { plugin, enabled: true, custom: choice.action === 'new' };
			if (index < 0) { library.push(entry); } else { library[index] = entry; }
			this.skill = undefined;
		}
		if (!active() || this.storage.get(key, StorageScope.WORKSPACE, '[]') !== saved) { return; }
		this.storage.store(key, JSON.stringify(library), StorageScope.WORKSPACE, StorageTarget.MACHINE);
		this.publish();
		this.warn(t("Updated project skills. Open Skills to select a workflow."));
	}

	private liveTools(skill?: Skill): LiveTool[] {
		const list: LiveTool[] = [];
		for (const host of this.mcp.servers.get()) {
			if (host.connectionState.get().state !== McpConnectionState.Kind.Running || host.cacheState.get() !== McpServerCacheState.Live) { continue; }
			const connection = host.connection.get();
			for (const tool of host.tools.get()) {
				const schema = JSON.stringify(tool.definition.inputSchema);
				if (schema.length > 4000) { continue; }
				const current = () => !!connection && host.connection.get() === connection && this.mcp.servers.get().includes(host) &&
					host.connectionState.get().state === McpConnectionState.Kind.Running && host.cacheState.get() === McpServerCacheState.Live && host.tools.get().includes(tool);
				list.push({ host, tool, current, server: host.definition.label, name: tool.definition.name, description: (tool.definition.description ?? '').slice(0, 400), schema });
			}
		}
		return permittedTools(list, skill);
	}

	private async answerTool(call: ToolCall, entry: LiveTool | undefined, session: Session, source: CancellationTokenSource): Promise<void> {
		let text: string | undefined;
		try {
			if (!entry) { return; }
			const current = () => entry.current() && this.trust.isWorkspaceTrusted() && this.running === session &&
				this.current === session && this.root === session.root && this.mode === 'agent' && this.automaticTools;
			const { host, tool } = entry;
			const name = t("MCP · {0} · {1}", entry.server, entry.name);
			const output = await reviewTool(call.input, {
				name, current,
				confirmCall: async args => (await this.dialogs.confirm({
					message: t("Allow the agent to run {0}?", name),
					detail: t("Source: {0}\nServer: {1}\nTool: {2}\nArguments: {3}\n\nThis sends the arguments to the server. The tool may change files or external services.", host.collection.label, entry.server, entry.name, args),
					primaryButton: t("Run Tool")
				})).confirmed,
				invoke: (args, token) => tool.call(args, undefined, token),
				confirmAttachment: async result => (await this.dialogs.confirm({
					message: t("Share this result with {0} and continue?", this.model.name),
					detail: result, primaryButton: t("Share Result")
				})).confirmed
			}, source.token);
			if (current()) { text = output?.text; }
		} catch {
			if (!source.token.isCancellationRequested) { this.warn(t("MCP request failed. No result was shared.")); }
		} finally {
			await this.channel.call('toolReply', { replyId: call.id, text }).catch(() => source.cancel());
		}
	}

	/** Manual MCP calls use a separate review and attach results to the composer. */
	private async pickTool(): Promise<void> {
		const root = this.root;
		const thread = this.current;
		const model = this.model;
		const available = () => this.trust.isWorkspaceTrusted() && root === this.root && thread === this.current &&
			model === this.model && !this.activeTask && !this.applying && this.mode === 'agent';
		if (this.toolRequest || !available()) { return; }
		const source = this.toolRequest = new CancellationTokenSource();
		this.publish();
		try {
			const live = (server: IMcpServer) => server.connectionState.get().state === McpConnectionState.Kind.Running &&
				server.cacheState.get() === McpServerCacheState.Live;
			const choices: { label: string; description?: string; server?: IMcpServer; tool?: IMcpTool; command?: McpCommandIds; toggle?: boolean }[] = [];
			for (const server of this.mcp.servers.get()) {
				if (!live(server)) { continue; }
				for (const tool of server.tools.get()) {
					choices.push({ label: tool.definition.name, description: server.definition.label, server, tool });
				}
			}
			choices.push({ label: this.automaticTools ? t("Disable Automatic Selection") : t("Enable Automatic Selection"), toggle: true });
			choices.push({ label: t("Manage MCP Servers"), command: McpCommandIds.ListServer },
				{ label: t("Add MCP Server"), command: McpCommandIds.AddConfiguration });
			const choice = await this.quick.pick(choices, {
				title: t("MCP Tools"), placeHolder: choices.length > 3 ? t("Choose a tool from a running server") : t("Start a server to see its tools here")
			}, source.token);
			if (!choice || source.token.isCancellationRequested || !available()) { return; }
			if (choice.toggle) {
				if (this.automaticTools) { this.automaticTools = false; }
				else if (model.provider === 'local') { this.warn(t("Select a connected model to use automatic tool selection.")); }
				else {
					const confirm = await this.dialogs.confirm({
						message: t("Enable automatic MCP selection for this window?"),
						detail: t("Agent prompts may share up to 20 live tool names, descriptions and schemas with {0}. Each call and each result still require approval. Skills can restrict the tool list.", model.name),
						primaryButton: t("Enable")
					});
					if (confirm.confirmed && available() && !source.token.isCancellationRequested) { this.automaticTools = true; }
				}
				return;
			}
			if (choice.command) { await this.commands.executeCommand(choice.command); return; }
			const { server, tool } = choice;
			if (!server || !tool) { return; }
			if (this.extra.size >= 8) { this.warn(t("Choose up to eight files")); return; }
			const connection = server.connection.get();
			const current = () => available() && this.mcp.servers.get().includes(server) && live(server) &&
				!!connection && server.connection.get() === connection && server.tools.get().includes(tool) && this.extra.size < 8;
			const name = t("MCP · {0} · {1}", server.definition.label, tool.definition.name);
			const input = await this.quick.input({
				title: name, value: '{}', prompt: t("JSON arguments · {0}", JSON.stringify(tool.definition.inputSchema).slice(0, 600)),
				validateInput: async value => toolArguments(value) ? undefined : t("Enter a JSON object of up to 4,000 characters.")
			}, source.token);
			if (input === undefined) { return; }
			const result = await reviewTool(input, {
				name, current,
				confirmCall: async args => (await this.dialogs.confirm({
					message: t("Run {0}?", name),
					detail: t("Source: {0}\nServer: {1}\nTool: {2}\nArguments: {3}\n\nThis sends the arguments to the server. The tool may change files or external services.", server.collection.label, server.definition.label, tool.definition.name, args),
					primaryButton: t("Run Tool")
				})).confirmed,
				invoke: (args, token) => tool.call(args, undefined, token),
				confirmAttachment: async text => (await this.dialogs.confirm({
					message: t("Attach this result to the composer?"),
					detail: t("Review the first 4,000 characters of tool text. Sending the prompt can share it with your selected model.\n\n{0}", text),
					primaryButton: t("Attach Result")
				})).confirmed
			}, source.token);
			if (result && current()) { this.extra.set(name, result); }
		} catch (error) {
			if (!source.token.isCancellationRequested) { this.warn(t("MCP request failed. {0}", error.message)); }
		} finally {
			this.toolRequest = undefined;
			source.dispose();
			this.publish();
		}
	}

	/** Compare two read-only runs without forwarding either provider's answer to the other. */
	private async compareModels(request: Request, implement = false): Promise<void> {
		const parent = this.current;
		const root = this.root;
		const first = this.model;
		const skill = this.skill;
		const files = [...this.files];
		const active = () => parent === this.current && root === this.root && first === this.model && skill === this.skill &&
			this.trust.isWorkspaceTrusted() && this.mode === 'agent' && !this.activeTask && !this.applying && !this.delegates.size;
		if (!active() || request.id !== parent?.id) { return; }
		if (first.provider === 'local') { this.warn(t("Select a connected model before comparing.")); return; }
		const prompt = (await this.quick.input({
			title: implement ? t("Compare Two Implementations") : t("Compare Models"), value: request.prompt?.slice(0, 4000),
			prompt: implement ? t("Describe the change. Both models may propose edits in separate threads.") : t("Ask both models the same read-only question."),
			validateInput: async value => value.trim() && value.length <= 4000 ? undefined : t("Enter a question of up to 4,000 characters.")
		}))?.trim();
		if (!prompt || !active()) { return; }
		const choice = await this.quick.pick(providers.map(item => ({
			label: item.label, provider: item, description: this.storage.get('codenith.lastModel.' + item.id, StorageScope.PROFILE) ?? item.example
		})), { title: t("Second Provider") });
		if (!choice || !active()) { return; }
		const name = (await this.quick.input({
			title: t("Second Model"), value: choice.description,
			prompt: t("Use a different model ID or provider. The active model stays selected."),
			validateInput: async value => !value.trim() || value.length > 200 || (choice.provider.id === first.provider && first.name === value.trim()) ?
				t("Enter a different model or provider.") : undefined
		}))?.trim();
		if (!name || !active()) { return; }
		const second: Model = { provider: choice.provider.id, name };
		const decision = await this.dialogs.confirm({
			message: t("Compare {0} and {1}?", first.provider + '/' + first.name, second.provider + '/' + name),
			detail: t("{0}\nFolder: {1}\nFiles: {2}\nSkill: {3}\n\nBoth models can read eligible saved Git files in separate worktrees. Neither receives the parent transcript or MCP tools. Up to {4} model requests across both runs. Cloud charges may apply.", prompt, root, files.join(', ') || '0', skill?.name ?? '—', this.maxCalls * 2),
			primaryButton: implement ? t("Generate Two Patches") : t("Start Comparison")
		});
		if (!decision.confirmed || !active()) { return; }
		const models = await Promise.all([first, second].map(item => this.resolveModel(item)));
		if (!active()) { return; }
		if (models.some(item => item.provider !== 'ollama' && !(item.provider === 'custom' && item.endpoint?.startsWith('http://')) && !item.key?.trim())) {
			this.warn(t("Configure both providers in Model Settings before comparing."));
			return;
		}
		const origin = parent ?? { id: generateUuid(), title: prompt.slice(0, 72), root, turns: [], when: Date.now() };
		const report: Turn = { prompt, mode: implement ? 'agent' : 'ask', answer: '', steps: [t("Compare Models")], edits: [] };
		this.skill = undefined;
		const controller = this.begin(origin, report);
		try {
			const alternatives = await this.startWorkers(origin, models.map(() => ({ prompt, readOnly: !implement })), models[0], files, skill, controller, { other: models[1], report });
			report.answer = controller.token.isCancellationRequested ? t("Comparison stopped.") : !implement ? t("Open either model thread to inspect its response.") :
				alternatives.map(child => {
					const changes = child.turns.flatMap(item => item.edits);
					return child.title + ' · ' + (changes.length ? changes.map(edit => {
						const stats = lineStats(edit);
						return edit.path + ' +' + stats.added + ' −' + stats.removed;
					}).join(', ') : t("No proposed changes"));
				}).join('\n') + '\n' + t("Open each worker to run isolated checks and review its proposal. Choose one implementation before applying changes.");
		} finally {
			this.finish(controller);
		}
	}

	/** One approved batch owns the foreground request until all workers have reported back. */
	private async autoDelegate(request: Request): Promise<void> {
		const goal = request.prompt?.trim();
		const researchOnly = request.researchOnly === true;
		const parent = this.current;
		const root = this.root;
		const model = this.model;
		const attachments = [...this.files];
		const skill = this.skill;
		const available = () => this.trust.isWorkspaceTrusted() && this.mode === 'agent' && !this.activeTask && !this.delegates.size &&
			!this.applying && parent === this.current && root === this.root && model === this.model && skill === this.skill;
		if (!goal || goal.length > 4000 || request.id !== parent?.id || !available()) { return; }
		const permission = researchOnly ? t("Research only") : t("Research and proposed edits");
		const decision = await this.dialogs.confirm({
			message: t("Plan and start up to three agents?"),
			detail: t("{0}\n\nFolder: {1}\nModel: {2}\nFiles: {3}\nAccess: {4}\n\nThe planner gets your goal and attached file names. Workers can read eligible saved Git files. Planning and worker requests may incur separate charges. Review changes before applying them.", goal, root, model.name, attachments.join(', ') || '0', permission) + (model.provider === 'local' ? '' : '\n' + t("Up to {0} model requests including planning.", this.maxCalls * 3 + 1)) + (skill ? '\n' + t("Worker skill · {0}", skill.name) : ''),
			primaryButton: t("Auto Delegate")
		});
		if (!decision.confirmed || !available()) { return; }
		const credentials = await this.credentials();
		if (!available()) { return; }
		const origin = parent ?? { id: generateUuid(), title: goal.split('\n')[0].slice(0, 72), root, turns: [], when: Date.now() };
		const report: Turn = { prompt: goal, mode: 'agent', answer: '', steps: [t("Planning independent tasks…")], edits: [] };
		this.skill = undefined;
		const controller = this.begin(origin, report);
		try {
			const assignments = await this.channel.call<Assignment[]>('planAssignments', {
				root, goal, researchOnly, files: attachments, model: credentials
			}, controller.token);
			if (controller.token.isCancellationRequested || !this.trust.isWorkspaceTrusted()) { return; }
			report.steps.push(t("Started {0} agents", assignments.length));
			const sessions = await this.startWorkers(origin, assignments, credentials, attachments, skill, controller);
			report.answer = sessions.map(session => {
				const turn = session.turns[0];
				const files = turn.edits.map(edit => edit.path).join(', ');
				return [session.title, turn.answer.slice(0, 2000), files && t("Proposed files · {0}", files)].filter(Boolean).join('\n');
			}).join('\n\n');
		} catch (error) {
			report.answer = t("Request failed. {0}", error.message);
		} finally {
			if (controller.token.isCancellationRequested) { report.answer = t("Batch stopped. Completed tasks remain in their threads."); }
			this.finish(controller);
		}
	}

	/** Dispatch independent requests. No parent transcript, permissions or model-generated commands are inherited. */
	private async delegate(request: Request): Promise<void> {
		const assignments = request.assignments;
		const skill = this.skill;
		const root = this.root;
		const parent = this.current;
		const model = this.model;
		const attachments = [...this.files];
		if (request.id !== parent?.id || !Array.isArray(assignments) || !assignments.length || assignments.length > 3 ||
			assignments.some(item => !item || typeof item.prompt !== 'string' || !item.prompt.trim() || item.prompt.length > 4000 || typeof item.readOnly !== 'boolean')) { return; }
		const available = () => this.trust.isWorkspaceTrusted() && this.mode === 'agent' && !this.activeTask && !this.applying &&
			parent === this.current && root === this.root && model === this.model && skill === this.skill && this.delegates.size + assignments.length <= 3;
		if (!available()) { this.warn(t("Finish an active task or switch to Agent first.")); return; }
		const decision = await this.dialogs.confirm({
			message: t("Start {0} delegated tasks?", assignments.length),
			detail: t("Folder: {0}\nModel: {1}\nFiles: {2}\n\nEach agent reads its own temporary copy of eligible saved Git files. The parent chat and other context stay out of these requests. Each task may incur separate model charges.", root, model.name, attachments.join(', ') || '0') + (model.provider === 'local' ? '' : '\n' + t("Up to {0} model requests across all workers.", this.maxCalls * assignments.length)) + (this.skill ? '\n' + t("Worker skill · {0}", this.skill.name) : ''),
			primaryButton: t("Start Agents")
		});
		if (!decision.confirmed || !available()) { return; }
		const credentials = await this.credentials();
		if (!available()) { return; }
		const origin = parent ?? { id: generateUuid(), title: t("Parallel Agents"), root, turns: [], when: Date.now() };
		if (!parent) {
			this.current = origin;
			this.threads.unshift(origin);
		}
		this.skill = undefined;
		await this.startWorkers(origin, assignments, credentials, attachments, skill);
	}

	private async startWorkers(origin: Session, assignments: Assignment[], credentials: Model, attachments: string[], skill?: Skill, batch?: CancellationTokenSource, comparison?: { other: Model; report: Turn }): Promise<Session[]> {
		const model = (index: number) => comparison && index === 1 ? comparison.other : credentials;
		const sessions = assignments.map(({ prompt, readOnly }, index) => {
			const turn: Turn = { prompt, steps: [], answer: '', edits: [], mode: readOnly ? 'ask' : 'agent' };
			const role = readOnly ? t("Research") : t("Implement");
			const session: Session = {
				id: generateUuid(), parentId: origin.id, root: origin.root, turns: [turn], when: Date.now(),
				title: comparison ? model(index).provider + '/' + model(index).name : t("{0} · {1}", role, prompt.trim().split('\n')[0].slice(0, 60))
			};
			this.delegates.set(session, new CancellationTokenSource(batch?.token));
			return session;
		});
		if (comparison) { comparison.report.comparison = sessions.map(session => session.id); }
		this.threads.unshift(...sessions);
		this.saveHistory();
		this.publish();
		this.surfaces.forEach(surface => void surface.postMessage({ type: 'delegated' }));
		await Promise.all(sessions.map((session, index) => this.runDelegate(session, model(index), attachments, skill)));
		return sessions;
	}

	private async runDelegate(session: Session, model: Model, attachments: string[], skill?: Skill): Promise<void> {
		const controller = this.delegates.get(session)!;
		const turn = session.turns[0];
		const requestId = session.id;
		const progress = this.channel.listen<AgentProgress>('progress', requestId)(update => {
			if (controller.token.isCancellationRequested) { return; }
			if (update.meter) {
				turn.meter = update.meter;
				this.publishMeter(session, turn);
				return;
			}
			if (update.usage) { turn.usage = update.usage; this.publish(); return; }
			turn.draft = update.draft;
			if (update.step) { turn.steps.push(update.step); this.publish(); }
			if (update.draft !== undefined && this.trust.isWorkspaceTrusted() && (this.current === session || this.beside.includes(session))) {
				this.surfaces.forEach(surface => void surface.postMessage({ type: 'draft', id: session.id, text: update.draft }));
			}
		});
		try {
			const payload: AgentRequest = {
				requestId, skill, maxCalls: this.maxCalls, root: session.root, prompt: turn.prompt, attachments, history: [], selection: '',
				plan: false, ask: turn.mode === 'ask', model
			};
			const result = await this.channel.call<Turn>('delegate', payload, controller.token);
			if (!controller.token.isCancellationRequested && this.trust.isWorkspaceTrusted()) { Object.assign(turn, result); turn.workerOutcome = 'completed'; }
		} catch (error) {
			turn.workerOutcome = 'failed';
			turn.answer = t("Request failed. {0}", error.message);
		} finally {
			if (controller.token.isCancellationRequested) { turn.workerOutcome = 'stopped'; turn.answer = t("Stopped. No edits applied."); turn.edits = []; }
			turn.draft = undefined;
			progress.dispose();
			this.delegates.delete(session);
			controller.dispose();
			this.saveHistory();
			this.publish();
		}
	}

	private tabKey(): string {
		return 'codenith.tab.' + this.model.provider + (this.model.provider === 'custom' ? '.' + this.model.endpoint : '');
	}

	private tabModel(): Model {
		return { provider: this.model.provider, name: this.tabName || this.model.name, endpoint: this.model.endpoint };
	}

	private async credentials(): Promise<Model> {
		const resolve = (model: Model) => this.resolveModel(model);
		if (this.autoRoutes) {
			return { provider: this.model.provider, name: 'Auto', strategy: this.strategy, routes: await Promise.all(this.autoRoutes.map(resolve)) };
		}
		return resolve(this.model);
	}

	private async send(prompt: string, check?: CheckResult, editOffset?: number, editFiles = false, resuming = false, recovery = false): Promise<void> {
		this.checkWorkspace();
		const mode = this.mode;
		if (this.activeTask) { this.warn(t("Wait for the current request or stop it first.")); return; }
		if (this.current?.turns.some(turn => turn.edits.some(e => e.state === 'pending'))) {
			this.warn(t("Review the pending edits before continuing.")); return;
		}
		const session: Session = this.current ?? { id: generateUuid(), title: prompt.split('\n')[0].slice(0, 72), when: Date.now(), root: this.root, turns: [] };
		const history = session.turns.slice(-16).map(({ prompt, answer, sources }) => ({ prompt, answer, sources }));
		const turn: Turn = { prompt, steps: [], answer: '', edits: [], mode,
			journal: !check && !editFiles && editOffset === undefined ? [] : undefined };
		const snapshot = this.selection;
		const selection = snapshot?.text ?? '';
		const attachments = snapshot ? [snapshot.path, ...[...this.files].filter(path => path !== snapshot.path)] : [...this.files];
		const skill = !editFiles && editOffset === undefined && !check ? this.skill : undefined;
		if (skill) { this.skill = undefined; }
		const catalog = !recovery && this.automaticTools && mode === 'agent' && this.model.provider !== 'local' && !check && !editFiles && editOffset === undefined ? this.liveTools(skill) : [];
		const tools = catalog.length ? catalog.map(({ server, name, description, schema }) => ({ server, name, description, schema })) : undefined;
		const context = [...this.extra.values()];
		const problems = context.find(item => item.kind === 'problems');
		const folder = this.roots.find(folder => folder.uri.fsPath === session.root);
		if (problems && folder) {
			problems.problems = this.markers.read({ severities: MarkerSeverity.Error | MarkerSeverity.Warning }).flatMap(marker => {
				const path = relativePath(folder.uri, marker.resource);
				return path && allowed(path) ? [{ path, line: marker.startLineNumber, message: marker.message.slice(0, 500) }] : [];
			}).slice(0, 40);
		}
		const requestId = generateUuid();
		this.selection = undefined;
		this.files.clear();
		this.extra.clear();
		this.activeAgentId = mode === 'agent' && this.model.provider !== 'local' && !editFiles && editOffset === undefined ? requestId : undefined;
		const provider = this.model;
		const routes = this.autoRoutes;
		const automaticTools = this.automaticTools;
		const limit = this.maxCalls;
		if (mode === 'agent' && !check && !editFiles && editOffset === undefined) {
			this.followUps.begin(session, generateUuid(), resuming);
		}
		let completed = false;
		const controller = this.begin(session, turn);
		const progress = this.channel.listen<AgentProgress>('progress', requestId)(update => {
			if (controller.token.isCancellationRequested) { return; }
			if (update.journal && turn.journal) { turn.journal = update.journal; this.saveHistory(); return; }
			if (update.call) { void this.answerTool(update.call, catalog[update.call.index], session, controller); return; }
			if (update.meter) {
				turn.meter = update.meter;
				this.publishMeter(session, turn);
				return;
			}
			if (update.usage) { turn.usage = update.usage; this.publish(); return; }
			turn.draft = update.draft;
			if (update.step) { turn.steps.push(update.step); if (turn.journal) { this.saveHistory(); } }
			if (update.draft !== undefined && this.trust.isWorkspaceTrusted()) {
				this.surfaces.forEach(surface => void surface.postMessage({ type: 'draft', id: session.id, text: update.draft }));
			} else { this.publish(); }
		});
		try {
			const model = await this.credentials();
			if (snapshot && (snapshot.document.isDisposed() || snapshot.document.getVersionId() !== snapshot.version)) {
				throw Error(t("The selected code changed. Select it again before sending."));
			}
			const payload: AgentRequest = { userRules: this.storage.get('codenith.personalRules', StorageScope.PROFILE), maxCalls: this.maxCalls, tools, skill, context, requestId, root: session.root, prompt, history, attachments, selection, editOffset, editFiles, plan: mode === 'plan', ask: mode === 'ask', debug: mode === 'debug', model, check };
			const result = await this.channel.call<Turn>('task', payload, controller.token);
			if (!controller.token.isCancellationRequested) {
				Object.assign(turn, result);
				completed = !!turn.answer && !turn.limitReached;
			} else { turn.answer = t("Stopped. No edits applied."); }
		} catch (error) {
			turn.answer = controller.token.isCancellationRequested ? t("Stopped. No edits applied.") : t("Request failed. {0}", error.message);
		} finally {
			if (!completed && !controller.token.isCancellationRequested && turn.journal && turn.mode === 'agent') {
				turn.interrupted = true;
				if (!turn.edits.length) { turn.edits = turn.journal; }
			}
			turn.journal = undefined;
			turn.draft = undefined;
			progress.dispose();
			const next = this.followUps.finish(session, completed && !controller.token.isCancellationRequested &&
				this.canContinue(session) && provider === this.model && routes === this.autoRoutes &&
				automaticTools === this.automaticTools && limit === this.maxCalls);
			this.finish(controller);
			if (next) { await this.send(next, undefined, undefined, false, true); }
		}
	}

	private saveHistory(): void {
		if (!this.trust.isWorkspaceTrusted()) { return; }
		const snapshot = saveSessions({
			threads: this.threads, current: this.current, root: this.root, mode: this.mode,
			background: new Set(this.delegates.keys())
		}, this.proposals, this.running, t("Interrupted. Send a new request to continue."));
		this.storage.store(historyKey, snapshot, StorageScope.WORKSPACE, StorageTarget.MACHINE);
		this.storage.remove(threadKey, StorageScope.WORKSPACE);
	}

	private activeFile() {
		const editor = getCodeEditor(this.editors.activeTextEditorControl);
		const doc = editor?.getModel();
		if (!editor || !doc || doc.uri.scheme !== 'file') { return; }
		const folder = this.workspace.getWorkspaceFolder(doc.uri);
		const path = folder && relativePath(folder.uri, doc.uri);
		if (!folder || !path || !allowed(path)) { return; }
		return { editor, doc, path, root: folder.uri.fsPath };
	}

	private async editProjectFiles(): Promise<void> {
		if (this.activeTask || this.applying) { return; }
		if (!this.trust.isWorkspaceTrusted()) { return; }
		const root = this.activeFile()?.root ?? this.root;
		const folder = this.roots.find(f => f.uri.fsPath === root);
		if (!folder) { return; }
		const paths = await this.channel.call<string[]>('list', { root });
		const picked = await this.quick.pick(paths.map(label => ({ label })), {
			canPickMany: true, title: t("Edit Selected Files"), placeHolder: t("Choose up to eight files")
		});
		if (!picked?.length) { return; }
		if (picked.length > 8) { throw Error(t("Choose up to eight files")); }
		const prompt = await this.quick.input({ title: t("Edit Selected Files"), placeHolder: t("Describe the change to make…") });
		if (!prompt?.trim() || this.activeTask || this.applying || !this.trust.isWorkspaceTrusted() || !this.roots.some(f => f.uri.fsPath === root)) { return; }
		if (picked.some(({ label }) => this.textFiles.isDirty(URI.joinPath(folder.uri, label)))) {
			throw Error(t("Save your project files before editing a selection."));
		}
		this.root = root;
		this.select();
		this.mode = 'agent';
		this.switchMode(false);
		for (const item of picked) { this.files.add(item.label); }
		const task = this.send(prompt.trim().slice(0, 16000), undefined, undefined, true);
		const started = this.current;
		await task;
		if (started && this.current === started && started.turns.at(-1)?.edits.length) { await this.nextEdit(); }
	}

	private async undoReviewedEdit(): Promise<void> {
		const session = this.current;
		if (!session || this.activeTask || this.applying || this.mode !== 'agent') { return; }
		const options = session.turns.slice().reverse().flatMap(turn => turn.edits.filter(edit => edit.state === 'applied')
			.map(edit => ({ label: edit.path, description: turn.prompt.slice(0, 80), edit })));
		if (!options.length) { this.notifications.info(t("No applied edits in this thread.")); return; }
		const selected = await this.quick.pick(options, { title: t("Undo Reviewed Edit") });
		if (!selected || session !== this.current || this.activeTask || this.applying || !this.trust.isWorkspaceTrusted()) { return; }
		this.applying = true;
		try { await this.restore(selected.edit, true); }
		finally { this.applying = false; this.publish(); }
	}

	private async jumpChange(direction: 1 | -1): Promise<void> {
		const edit = this.lastReviewed;
		if (!edit || edit.state !== 'pending') { return this.nextEdit(direction); }
		const stops = reviewStops(edit.before, this.proposal(edit).candidate());
		const index = this.reviewIndex + direction;
		if (index < 0 || index >= stops.length) { return this.nextEdit(direction); }
		await this.review(edit, index);
	}

	private async askSelection(edit: boolean, diagnostic = false): Promise<void> {
		if (this.activeTask || this.applying) { return; }
		const active = this.activeFile();
		if (!active || !this.trust.isWorkspaceTrusted()) { this.warn(t("Open a source file in a trusted folder first.")); return; }
		const version = active.doc.getVersionId();
		const editorSelection = active.editor.getSelection();
		let selection: Range | null = editorSelection;
		let instruction: string | undefined;
		if (diagnostic) {
			const markers = this.markers.read({ resource: active.doc.uri, severities: MarkerSeverity.Error | MarkerSeverity.Warning });
			if (!markers.length) { this.notifications.info(t("No errors or warnings in this file.")); return; }
			const choice = await this.quick.pick(markers.map(marker => ({
				label: marker.message.slice(0, 240), description: active.path + ':' + marker.startLineNumber, marker
			})), { title: t("Edit a Diagnostic") });
			if (!choice || active.doc.isDisposed() || version !== active.doc.getVersionId()) { return; }
			const marker = choice.marker;
			const first = Math.max(1, marker.startLineNumber);
			const last = Math.min(active.doc.getLineCount(), Math.max(first, marker.endLineNumber));
			if (first > last) { return; }
			selection = new Range(first, 1, last, active.doc.getLineMaxColumn(last));
			if (selection.isEmpty()) { return; }
			instruction = t("Fix this diagnostic") + ' — ' + marker.message.slice(0, 500);
		}
		const selected = selection && !selection.isEmpty() ? selection : undefined;
		if (edit && this.textFiles.isDirty(active.doc.uri)) { this.warn(t("Save your project files before editing a selection.")); return; }
		if (edit && selected && active.doc.getValueLengthInRange(selected) > 8000) { this.warn(t("Select up to 8,000 characters to edit.")); return; }
		await this.channel.call('check', { root: active.root, path: active.path });
		const current = () => this.trust.isWorkspaceTrusted() && !this.activeTask && !this.applying && !active.doc.isDisposed()
			&& active.doc.getVersionId() === version && this.activeFile()?.doc === active.doc
			&& this.roots.some(folder => folder.uri.fsPath === active.root);
		if (!current()) { return; }
		const prompt = edit ? await this.quick.input({ title: t("Edit {0}", active.path), value: instruction, placeHolder: t("Describe the change to make…") }) : undefined;
		if (edit && (!prompt?.trim() || !current() || this.textFiles.isDirty(active.doc.uri))) { return; }
		if (active.root !== this.root || edit) {
			this.root = active.root;
			this.select();
		}
		if (!this.files.has(active.path) && this.files.size >= 8) { this.warn(t("Choose up to eight files")); return; }
		this.files.add(active.path);
		this.selection = selected ? {
			path: active.path, text: active.doc.getValueInRange(selected).slice(0, 8000), document: active.doc, version
		} : undefined;
		if (edit && prompt) {
			this.switchMode(false);
			this.mode = 'agent';
			const offset = selected ? active.doc.getOffsetAt(selected.getStartPosition()) : undefined;
			const task = this.send(prompt.trim().slice(0, 16000), undefined, offset, offset === undefined);
			const started = this.current;
			await task;
			const first = started === this.current && this.current?.turns.at(-1)?.edits[0];
			if (first) { await this.review(first); }
		} else {
			this.focusChat('focus');
		}
	}

	private proposal(edit: Edit): EditReview {
		let review = this.proposals.get(edit);
		if (!review) {
			review = new EditReview(edit);
			this.proposals.set(edit, review);
		}
		return review;
	}

	private async nextEdit(direction: 1 | -1 = 1): Promise<void> {
		const next = nextPending(this.current?.turns.flatMap(turn => turn.edits) ?? [], this.lastReviewed, direction);
		if (next) { await this.review(next, direction === -1 ? -1 : 0); }
		else { this.notifications.info(t("No pending edits in this thread.")); }
	}

	private async review(edit: Edit, index = 0): Promise<void> {
		this.checkWorkspace();
		if (this.recovered.has(edit)) {
			const session = this.current;
			await this.channel.call('check', { root: this.root, path: edit.path });
			if (session !== this.current || !this.trust.isWorkspaceTrusted()) { return; }
		}
		this.lastReviewed = edit;
		const after = edit.state === 'pending' ? this.proposal(edit).candidate() : edit.after;
		const stops = reviewStops(edit.before, after);
		this.reviewIndex = index < 0 ? stops.length - 1 : Math.min(index, stops.length - 1);
		const line = stops[this.reviewIndex];
		const uri = (text: string) => {
			const ref = URI.from({ scheme, path: '/' + generateUuid() + '/' + basename(URI.file(edit.path)) });
			this.reviews.set(ref.toString(), text);
			return ref;
		};
		this.switchMode(false);
		await this.editors.openEditor({
			original: { resource: uri(edit.before ?? '') }, modified: { resource: uri(after) },
			label: t("Review · {0}", edit.path), options: { pinned: false, selection: { startLineNumber: line, startColumn: 1 } }
		});
	}

	private async specialists(): Promise<void> {
		this.checkWorkspace();
		const session = this.current, root = this.root;
		if (this.mode !== 'agent' || this.activeTask || this.applying) { return; }
		const roles = await this.quick.pick([
			{ label: t("Investigator"), instruction: 'Trace the cause with file references and explain uncertainty.', readOnly: true },
			{ label: t("Implementer"), instruction: 'Propose the smallest production code change. Leave tests untouched.', readOnly: false },
			{ label: t("Test author"), instruction: 'Propose regression tests only. Preserve existing assertions.', readOnly: false },
			{ label: t("Reviewer"), instruction: 'Inspect correctness and missing edge cases. Give actionable feedback.', readOnly: true }
		], { canPickMany: true, title: t("Select up to three agents for independent Git worktrees") });
		if (!roles?.length || roles.length > 3) { return; }
		const goal = await this.quick.input({ title: t("Shared goal"), prompt: t("Each worker starts from saved, tracked files and returns a separate result.") });
		if (!goal?.trim() || session !== this.current || this.root !== root || !this.trust.isWorkspaceTrusted()) { return; }
		if (goal.length > 3700) { throw Error(t("Keep the goal under 3,700 characters.")); }
		await this.delegate({ type: 'delegate', id: session?.id, assignments: roles.map(role => ({ prompt: role.instruction + '\n' + goal, readOnly: role.readOnly })) });
	}

	private async implementPlan(): Promise<void> {
		this.checkWorkspace();
		const session = this.current;
		const plan = session?.turns.slice().reverse().find(turn => turn.mode === 'plan' && turn.answer && !turn.interrupted);
		if (!plan || !session || this.activeTask || this.applying) { this.notifications.info(t("Complete a plan first.")); return; }
		const edited = await this.quick.input({ title: t("Review and edit the plan before switching to Agent"), value: plan.answer.replace(/\r?\n/g, ' ').slice(0, 12000),
			prompt: t("Enter submits the edited instructions as a new Agent task.") });
		if (!edited?.trim() || this.current !== session || session.root !== this.root || this.activeTask || this.applying || !this.trust.isWorkspaceTrusted()) { return; }
		this.mode = 'agent';
		await this.send(edited.trim().slice(0, 12000));
	}

	private async resumeTask(): Promise<void> {
		this.checkWorkspace();
		const thread = this.current;
		const last = thread?.turns.slice().reverse().find(turn => turn.interrupted);
		if (!thread || !last) { this.notifications.info(t("No interrupted task in this thread.")); return; }
		const model = this.model;
		const ready = () => this.trust.isWorkspaceTrusted() && this.current === thread && thread.root === this.root && this.model === model &&
			!this.activeTask && !this.applying && !this.skill && !this.selection && !this.files.size && !this.extra.size &&
			!thread.turns.some(turn => turn.edits.some(edit => edit.state === 'pending'));
		if (!ready()) { this.notifications.info(t("Review pending changes and clear any attached context first.")); return; }
		const paths = last.edits.map(edit => edit.path + ' · ' + edit.state);
		const choice = await this.dialogs.confirm({ message: t("Continue this task with {0}?", model.name),
			detail: last.prompt.slice(0, 700) + '\n\n' + paths.join('\n') + '\n\n' + t("Starts a new request using current project files and recent chat. Reattach other context separately. Previous commands, tools and approvals will not be replayed."),
			primaryButton: t("Continue from checkpoint") });
		if (!choice.confirmed || !ready() || !last.interrupted) { return; }
		for (const edit of last.edits) {
			const checked = await this.channel.call<{ text: string | null }>('check', { root: thread.root, path: edit.path });
			const uri = URI.joinPath(URI.file(thread.root), edit.path);
			if (this.textFiles.isDirty(uri) || (edit.state === 'applied' && checked.text !== edit.after)) {
				throw Error(t("Save and review changed files before continuing."));
			}
		}
		if (!ready()) { return; }
		this.mode = last.mode ?? 'ask';
		last.interrupted = undefined;
		this.followUps.pause();
		await this.send('Continue the interrupted task. Recheck files first. Do not repeat completed actions or rejected proposals.\n' +
			JSON.stringify({ reviewed: paths, task: last.prompt }).slice(0, 15700), undefined, undefined, false, false, true);
	}

	private async restoreBatch(): Promise<void> {
		this.checkWorkspace();
		const thread = this.current;
		const turn = thread?.turns.slice().reverse().find(item => item.edits.some(edit => edit.state === 'applied'));
		if (!thread || !turn || !this.canContinue(thread) || this.activeTask) { this.notifications.info(t("Choose an idle Agent thread with applied edits.")); return; }
		const edits = turn.edits.filter(edit => edit.state === 'applied');
		if (turn.expired || edits.some(edit => edit.before === null)) { throw Error(t("Use per-file restore for new files or incomplete checkpoints.")); }
		const confirmed = await this.dialogs.confirm({ message: t("Restore {0} files together?", edits.length),
			detail: edits.map(edit => edit.path).join('\n') + '\n\n' + t("Any conflicting change blocks the batch. Restored buffers can be undone in the editor."), primaryButton: t("Restore change set") });
		if (!confirmed.confirmed || !this.canContinue(thread) || this.activeTask) { return; }
		this.applying = true;
		const refs: IDisposable[] = [];
		try {
			const changes: ResourceTextEdit[] = [];
			const valid: (() => boolean)[] = [];
			for (const edit of edits) {
				const state = await this.channel.call<{ path: string; text: string | null }>('check', { root: thread.root, path: edit.path });
				const uri = URI.file(state.path);
				const ref = await this.textModels.createModelReference(uri);
				refs.push(ref);
				const doc = ref.object.textEditorModel, version = doc.getVersionId();
				valid.push(() => !doc.isDisposed() && doc.getVersionId() === version && canRestore(edit, state.text, doc.getValue(), this.textFiles.isDirty(uri)));
				const patch = replacementRange(doc.getValue(), edit.before!.replace(/^\uFEFF/, ''));
				const range = Range.fromPositions(doc.getPositionAt(patch.start), doc.getPositionAt(patch.end));
				changes.push(new ResourceTextEdit(uri, { range, text: patch.text }, version));
			}
			if (thread !== this.current || this.mode !== 'agent' || this.root !== thread.root || !this.trust.isWorkspaceTrusted() ||
				this.activeTask || !valid.every(check => check())) { throw Error(t("The change set is stale. No files were restored.")); }
			if (!(await this.bulkEdits.apply(changes, { label: t("Restore Codenith change set") })).isApplied) { throw Error(t("Restore was cancelled.")); }
			for (const edit of edits) { edit.state = 'restored'; this.recovered.delete(edit); }
			this.saveHistory();
		} finally { for (const ref of refs) { ref.dispose(); } this.applying = false; this.publish(); }
	}

	private async checkGoal(): Promise<void> {
		const root = this.root;
		const goal = await this.quick.input({ title: t("Describe a project check"), prompt: t("For example, run Node tests with coverage or check TypeScript types.") });
		if (!goal?.trim() || this.root !== root) { return; }
		const choices = checks.map(label => ({ label, score: goalScore(goal, label) })).sort((a, b) => b.score - a.score);
		const selected = await this.quick.pick(choices, { title: t("Select the exact command to review"), placeHolder: goal });
		if (selected && root === this.root) { await this.runCheck(selected.label); }
	}

	private async debugLoop(): Promise<void> {
		this.checkWorkspace();
		if (this.mode !== 'agent' || this.activeTask || this.applying) { this.notifications.info(t("Switch to an idle Agent thread first.")); return; }
		const root = this.root;
		const baseline = await this.runCheck(undefined, true);
		const session = this.current;
		if (!session || !baseline || baseline.trial || baseline.exitCode === 0 || baseline.exitCode === null || root !== this.root ||
			session.turns.at(-1)?.check !== baseline || !this.canContinue(session)) { return; }
		await this.diagnose({ type: 'repair', id: session.id, index: session.turns.length - 1 }, true);
	}

	private async runCheck(requested?: string, isolated = false, hook?: Edit): Promise<CheckResult | undefined> {
		this.checkWorkspace();
		const root = this.root;
		const mode = this.mode;
		const session = this.current;
		const pending = () => session?.turns.flatMap(turn => turn.edits).filter(edit => edit.state === 'pending') ?? [];
		const proposals = pending().map(edit => ({ edit, version: this.proposal(edit).version }));
		const validate = () => {
			this.checkWorkspace();
			if (root !== this.root || session !== this.current || this.activeTask || (this.applying && !hook) || mode !== this.mode || !canRunChecks(mode)) {
				throw Error(t("Choose Agent or Debug and finish the current task before running a check."));
			}
			const edits = pending();
			if (edits.length !== proposals.length || proposals.some(({ edit, version }, index) => edit !== edits[index] || version !== this.proposal(edit).version)
				|| (edits.length && (!isolated || mode !== 'agent'))) {
				throw Error(t("Review the pending edits before continuing."));
			}
			if (this.models.getModels().some(doc => doc.uri.scheme === 'file' && this.workspace.getWorkspaceFolder(doc.uri)?.uri.fsPath === root && this.textFiles.isDirty(doc.uri))) {
				throw Error(t("Save your project files before running a check."));
			}
		};
		validate();
		const command = requested ? checks.find(item => item === requested) :
			(await this.quick.pick(checks.map(label => ({ label })), { title: t("Run Project Check"), placeHolder: root }))?.label;
		if (!command) { return; }
		validate();
		const trial = hook ? [hook] : isolated ? proposals.map(({ edit }) => ({ ...edit, after: this.proposal(edit).candidate() })).filter(edit => edit.after !== edit.before) : undefined;
		const approval = await this.dialogs.confirm(isolated ? {
			message: hook ? t("Run {0} and apply {1} only if it passes?", command, hook.path) : t("Run {0} in Docker?", command),
			detail: t("Project: {0}\nImage: {1}\nSelected proposals: {2}\n\nRuns a temporary copy of eligible text files offline for up to two minutes. The image must already be installed.", root, checkImage(command), trial?.map(edit => edit.path).join(', ') || '0'),
			primaryButton: hook ? t("Check and Apply") : t("Run Isolated")
		} : {
			message: t("Run {0}?", command),
			detail: t("Folder: {0}\n\nProject scripts run as your user and can change files or access the network. Output stays local unless you share it. Timeout: 2 minutes.", root),
			primaryButton: t("Run Check")
		});
		if (!approval.confirmed) { return; }
		validate();
		const turn: Turn = { prompt: command, answer: '', steps: [t("Running {0}", command)], edits: [], mode };
		const thread = session ?? { id: generateUuid(), title: command, when: Date.now(), root, turns: [] };
		const controller = this.begin(thread, turn);
		const progressId = generateUuid();
		const progress = this.channel.listen<AgentProgress>('progress', progressId)(update => {
			if (controller.token.isCancellationRequested || update.draft === undefined) { return; }
			turn.draft = update.draft;
			this.surfaces.forEach(surface => void surface.postMessage({ type: 'draft', id: thread.id, text: update.draft }));
		});
		try {
			const result = await this.channel.call<CheckResult>('verify', { root, command, progressId, trial }, controller.token);
			turn.check = result;
			turn.answer = hook && result.exitCode === 0 ? t("Before Apply Hook passed. Rechecking the file.") : result.trial
				? (result.exitCode === 0 ? t("Proposed changes passed in Docker. Review before applying.") : t("Proposed changes failed in Docker. Workspace unchanged."))
				: result.exitCode === 0 ? t("Check passed") : t("Check failed");
			turn.steps = [];
			return controller.token.isCancellationRequested ? undefined : result;
		} catch (error) {
			turn.steps = [];
			turn.answer = controller.token.isCancellationRequested ? t("Check stopped.") : t("Check failed. {0}", error.message);
			return undefined;
		} finally {
			progress.dispose();
			turn.draft = undefined;
			this.finish(controller);
		}
	}

	private async diagnose(request: Request, repair = false): Promise<void> {
		const session = this.current;
		const check = session && session.id === request.id && Number.isInteger(request.index) && session.turns[request.index!]?.check;
		const mode = this.mode;
		if (!session || !check || this.running || !canRunChecks(mode) || (repair && (check.exitCode === 0 || check.trial))) { return; }
		if (this.model.provider === 'local') { await this.configure(); }
		const model = this.model;
		if (model.provider === 'local' || session !== this.current) { return; }
		const decision = await this.dialogs.confirm({
			message: t("Share this output with {0}?", model.name),
			detail: t("The displayed output may contain sensitive information. It will be included in the next model request with project context."),
			primaryButton: repair ? t("Repair and Test") : t("Diagnose")
		});
		if (decision.confirmed && session === this.current && model === this.model && this.mode === mode) {
			const before = session.turns.length;
			const prompt = repair ? t("Repair the cause of the failure in {0}. Make minimal changes. Preserve test assertions and verification settings. I will review the proposed patch after an isolated rerun.", check.command) : mode === 'debug' ? t("Diagnose the failure from {0} and suggest a verification step.", check.command) : t("Diagnose the failure from {0} and propose a fix.", check.command);
			await this.send(prompt, check);
			if (repair && this.current === session && this.mode === 'agent' && session.turns.length === before + 1 &&
				session.turns[before].edits.some(edit => edit.state === 'pending')) {
				await this.runCheck(check.command, true);
			}
		}
	}

	private begin(session: Session, turn: Turn): CancellationTokenSource {
		this.toolRequest?.cancel();
		const controller = this.controller = new CancellationTokenSource();
		this.current = this.running = session;
		session.turns.push(turn);
		session.when = Date.now();
		const index = this.threads.indexOf(session);
		if (index >= 0) { this.threads.splice(index, 1); }
		this.threads.unshift(session);
		this.saveHistory();
		this.publish();
		return controller;
	}

	private finish(controller: CancellationTokenSource): void {
		controller.dispose();
		this.controller = undefined;
		this.activeAgentId = undefined;
		this.running = undefined;
		this.publish();
		this.saveHistory();
	}

	/** Check the latest disk and buffer contents after confirmation. Never undo later user work. */
	private async restore(edit: Edit, selective = false): Promise<void> {
		const root = this.root;
		const session = this.current;
		const approved = await this.dialogs.confirm({
			message: edit.before === null ? t("Remove the new file {0}?", edit.path) : t("Restore {0} to its checkpoint?", edit.path),
			detail: selective && edit.before !== null ? t("Undo the reviewed change and keep separate saved edits. Overlaps will block undo.") : t("Only this file will be restored. Later changes will block the restore."),
			primaryButton: t("Restore")
		});
		if (!approved.confirmed) { return; }
		const { path, text } = await this.channel.call<{ path: string; text: string | null }>('check', { root, path: edit.path });
		const uri = URI.file(path);
		const ref = edit.before === null ? undefined : await this.textModels.createModelReference(uri);
		try {
			const doc = ref?.object.textEditorModel ?? this.models.getModel(uri);
			const dirty = this.textFiles.isDirty(uri);
			const exact = canRestore(edit, text, doc?.getValue(), dirty);
			const restored = exact ? edit.before : selective && text !== null && !dirty && doc?.getValue() === text.replace(/^\uFEFF/, '') ? undoCandidate(edit, text) : undefined;
			if (session !== this.current || this.mode !== 'agent' || root !== this.root || !this.trust.isWorkspaceTrusted() ||
				restored === undefined || edit.state !== 'applied') {
				throw Error(t("The file has changed since this checkpoint. Your changes were kept."));
			}
			let change: ResourceFileEdit | ResourceTextEdit;
			if (restored === null) {
				change = new ResourceFileEdit(uri, undefined, { recursive: false });
			} else {
				const patch = replacementRange(doc!.getValue(), restored.replace(/^\uFEFF/, ''));
				const range = Range.fromPositions(doc!.getPositionAt(patch.start), doc!.getPositionAt(patch.end));
				change = new ResourceTextEdit(uri, { range, text: patch.text }, doc!.getVersionId());
			}
			if (!(await this.bulkEdits.apply([change], { label: t("Restore {0}", edit.path) })).isApplied) {
				throw Error(t("The edit could not be applied."));
			}
			edit.state = 'restored';
			this.recovered.delete(edit);
			this.saveHistory();
		} finally { ref?.dispose(); }
	}

	/** Rebase only the selected hunks. Updating a proposal never writes to disk. */
	private async resolveProposal(edit: Edit, review: EditReview): Promise<void> {
		const session = this.current;
		const root = this.root;
		const valid = () => this.current === session && this.root === root && this.trust.isWorkspaceTrusted() && this.mode === 'agent' && edit.state === 'pending';
		const read = async () => {
			const { text, path } = await this.channel.call<{ text: string | null; path: string }>('check', { root, path: edit.path });
			const uri = URI.file(path);
			const doc = this.models.getModel(uri);
			if (!valid() || this.textFiles.isDirty(uri) || doc && doc.getValue() !== text?.replace(/^\uFEFF/, '')) {
				throw Error(t("This file has newer or unsaved edits. Save or revert it before retrying."));
			}
			if (text === null) { throw Error(t("The file was removed. Restore it or request a new proposal.")); }
			return text;
		};
		const current = await read();
		if (current === edit.before) { this.recovered.delete(edit); this.warn(t("No newer changes to merge.")); return; }
		const parts = mergeProposal(edit.before, current, review.candidate());
		const display = (value: string) => value.length > 900 ? value.slice(0, 900) + '…' : value || t("(empty)");
		let result = '';
		for (const part of parts) {
			if (typeof part === 'string') { result += part; continue; }
			const pick = await this.dialogs.prompt<'current' | 'proposed'>({
				message: t("Resolve {0} · base line {1}", edit.path, part.line),
				detail: t("Original\n{0}\n\nCurrent file\n{1}\n\nProposal\n{2}\n\nReview the merged diff before applying.", display(part.base), display(part.current), display(part.proposed)),
				buttons: [
					{ label: t("Keep Current"), run: () => 'current' },
					{ label: t("Use Proposal"), run: () => 'proposed' }
				],
				cancelButton: true
			});
			if (!pick.result || !valid()) { return; }
			result += part[pick.result];
		}
		if (await read() !== current) { throw Error(t("The file changed again. Resolve against the latest version.")); }
		if (result === current) {
			edit.state = 'rejected';
			this.warn(t("Kept the current file. No changes were written."));
		} else {
			if (new TextEncoder().encode(result).length > 262144) { throw Error(t("Merged text exceeds 256 KiB.")); }
			edit.before = current;
			edit.after = result;
			this.proposals.set(edit, new EditReview(edit, review.version + 1));
			this.warn(t("Merged proposal ready. Review and apply it separately."));
		}
		this.recovered.delete(edit);
	}

	private async apply(edit: Edit, after: string): Promise<void> {
		const root = this.root;
		const session = this.current;
		const setting = this.applyHook;
		const read = async () => {
			const { path, text } = await this.channel.call<{ path: string; text: string | null }>('check', { root, path: edit.path });
			if (text !== edit.before && session === this.current && this.trust.isWorkspaceTrusted()) {
				this.recovered.set(edit, 'changed');
				this.publish();
				throw Error(t("This file changed. Resolve the proposal before applying."));
			}
			if (setting !== this.applyHook || edit.state !== 'pending' || text !== edit.before || session !== this.current || this.mode !== 'agent' || this.root !== root || !this.trust.isWorkspaceTrusted()) {
				throw Error(t("The file or project changed. Reject this suggestion and try again."));
			}
			return { path, text };
		};
		if (setting !== undefined) {
			await read();
			const passed = await runApplyHook(setting, edit, after, (command, trial) => this.runCheck(command, true, trial));
			if (!passed) { this.warn(t("Before Apply Hook did not pass. The proposal is still pending.")); return; }
		}
		const { path, text } = await read();
		const uri = URI.file(path);
		const options = { label: t("Codenith edit · {0}", edit.path) };
		if (text === null) {
			if (this.models.getModel(uri)) { throw Error(t("The target file is already open.")); }
			const create = new ResourceFileEdit(undefined, uri, { overwrite: false, contents: Promise.resolve(VSBuffer.fromString(after)) });
			if (!(await this.bulkEdits.apply([create], options)).isApplied) { throw Error(t("Could not create this file.")); }
		} else {
			const ref = await this.textModels.createModelReference(uri);
			try {
				const doc = ref.object.textEditorModel;
				if (session !== this.current || this.mode !== 'agent' || this.textFiles.isDirty(uri) || doc.getValue() !== text.replace(/^\uFEFF/, '') || this.root !== root || !this.trust.isWorkspaceTrusted()) {
					throw Error(t("This file has newer or unsaved edits. Save or revert it before retrying."));
				}
				const patch = replacementRange(doc.getValue(), after.replace(/^\uFEFF/, ''));
				const range = Range.fromPositions(doc.getPositionAt(patch.start), doc.getPositionAt(patch.end));
				const change = new ResourceTextEdit(uri, { range, text: patch.text }, doc.getVersionId());
				if (!(await this.bulkEdits.apply([change], options)).isApplied) { throw Error(t("The edit could not be applied.")); }
			} finally { ref.dispose(); }
		}
		edit.after = after;
		edit.state = 'applied';
		this.proposals.delete(edit);
		this.recovered.delete(edit);
		this.saveHistory();
		if (this.overlay.hidden || this.coding) { await this.editors.openEditor({ resource: uri, options: { pinned: true } }); }
	}
}

class StartCodenith implements IWorkbenchContribution {
	constructor() {
		getWorkbenchContribution<CodenithWorkbench>(agentId).start();
	}
}

registerWorkbenchContribution2(agentId, CodenithWorkbench, WorkbenchPhase.BlockRestore);
registerWorkbenchContribution2('workbench.contrib.codenith.start', StartCodenith, WorkbenchPhase.AfterRestored);
