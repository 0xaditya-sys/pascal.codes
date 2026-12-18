/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import './codenith.css';
import { Codicon } from '../../../../base/common/codicons.js';
import { mainWindow } from '../../../../base/browser/window.js';
import { Disposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { localize } from '../../../../nls.js';
import { MenuId, MenuRegistry } from '../../../../platform/actions/common/actions.js';
import { IWorkbenchLayoutService } from '../../../services/layout/browser/layoutService.js';
import { IEditorService } from '../../../services/editor/common/editorService.js';
import { WebviewInput } from '../../webviewPanel/browser/webviewEditorInput.js';
import { IWorkbenchContribution, registerWorkbenchContribution2, WorkbenchPhase } from '../../../common/contributions.js';

MenuRegistry.appendMenuItem(MenuId.LayoutControlMenu, {
	group: '1_layout',
	order: -1,
	command: {
		id: 'codenith.toggle',
		title: localize('codenith.toggle', "Switch Between Agent and Editor"),
		icon: Codicon.hubot
	}
});

/**
 * Give the built-in agent the area below the native title bar. The normal editor
 * grid remains mounted, so switching back never changes a user's saved layout.
 */
class AgentLayout extends Disposable implements IWorkbenchContribution {
	static readonly ID = 'workbench.contrib.codenith';
	private active: HTMLElement | undefined;

	constructor(
		@IEditorService private readonly editors: IEditorService,
		@IWorkbenchLayoutService private readonly layout: IWorkbenchLayoutService
	) {
		super();
		this._register(editors.onDidActiveEditorChange(() => this.update()));
		this._register(editors.onDidVisibleEditorsChange(() => this.update()));
		this._register(layout.onDidLayoutMainContainer(() => this.update()));
		this._register(layout.onDidChangePartVisibility(() => this.update()));
		this._register(toDisposable(() => this.reset()));
		this.update();
	}

	private reset(): void {
		this.active?.classList.remove('codenith-agent-workspace');
		this.active?.style.removeProperty('--codenith-top');
		this.active = undefined;
	}

	private update(): void {
		const editor = this.editors.activeEditor;
		if (!(editor instanceof WebviewInput) || editor.isDisposed() ||
			editor.extension?.id.value !== 'codenith.agent' || editor.webview.providedViewType !== 'codenith.agent') {
			this.reset();
			return;
		}

		const element = editor.webview.container;
		if (element.ownerDocument !== mainWindow.document) {
			this.reset();
			return;
		}
		if (this.active !== element) {
			this.reset();
			this.active = element;
			element.classList.add('codenith-agent-workspace');
		}
		element.style.setProperty('--codenith-top', this.layout.mainContainerOffset.top + 'px');
	}
}

registerWorkbenchContribution2(AgentLayout.ID, AgentLayout, WorkbenchPhase.AfterRestored);
