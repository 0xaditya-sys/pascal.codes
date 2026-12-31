/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import type { Palette } from '../../../../platform/codenith/common/preferences.js';

/** Build native theme defaults. Webviews inherit the resolved colors, including user edits. */
export function workbenchColors(light: boolean, custom?: Palette) {
	const canvas = custom?.background ?? (light ? '#ffffff' : '#181818');
	const text = custom?.foreground ?? (light ? '#242424' : '#e4e4e4');
	const accent = custom?.accent ?? (light ? '#202020' : '#ffffff');
	const shade = (weight: number) => {
		const channels = [1, 3, 5].map(offset => {
			const from = parseInt(canvas.slice(offset, offset + 2), 16);
			const to = parseInt(text.slice(offset, offset + 2), 16);
			return Math.round(from + (to - from) * weight).toString(16).padStart(2, '0');
		});
		return '#' + channels.join('');
	};
	const chrome = custom ? shade(.03) : light ? '#f5f5f5' : '#141414';
	const line = custom ? shade(.12) : light ? '#e0e0e0' : '#292929';
	const control = shade(.06);
	const selected = shade(.1);
	const secondary = shade(.84);
	const muted = shade(.68);
	const border = shade(.23);
	return {
		'foreground': text, 'descriptionForeground': muted, 'icon.foreground': secondary,
		'focusBorder': accent, 'selection.background': accent + '30', 'textLink.foreground': text,
		'titleBar.activeBackground': chrome, 'titleBar.inactiveBackground': chrome, 'titleBar.border': line,
		'titleBar.activeForeground': secondary, 'titleBar.inactiveForeground': muted,
		'commandCenter.background': control, 'commandCenter.foreground': secondary, 'commandCenter.border': line,
		'commandCenter.inactiveBorder': line, 'commandCenter.activeBackground': selected,
		'menubar.selectionBackground': control, 'menubar.selectionForeground': text,
		'menu.background': chrome, 'menu.foreground': secondary, 'menu.border': line,
		'menu.separatorBackground': line, 'menu.selectionBackground': control, 'menu.selectionForeground': text,
		'sideBar.background': chrome, 'sideBar.foreground': secondary, 'sideBar.border': line,
		'sideBarTitle.foreground': secondary, 'sideBarSectionHeader.background': chrome,
		'sideBarSectionHeader.foreground': secondary, 'sideBarSectionHeader.border': line,
		'activityBar.background': chrome, 'activityBar.foreground': text, 'activityBar.border': line,
		'activityBarTop.background': chrome, 'activityBarTop.foreground': text, 'activityBarTop.activeBorder': accent,
		'activityBarBadge.background': selected, 'activityBarBadge.foreground': text,
		'list.activeSelectionBackground': selected, 'list.activeSelectionForeground': text,
		'list.inactiveSelectionBackground': control, 'list.inactiveSelectionForeground': text,
		'list.hoverBackground': control, 'list.focusBackground': selected, 'list.focusOutline': border,
		'editor.background': canvas, 'editor.foreground': text, 'editorGutter.background': canvas,
		'editor.lineHighlightBackground': selected, 'editor.selectionBackground': accent + '30',
		'editorLineNumber.foreground': shade(.51), 'editorLineNumber.activeForeground': text,
		'editorGroup.border': line, 'editorGroupHeader.tabsBackground': chrome, 'editorGroupHeader.tabsBorder': line,
		'editorGroup.emptyBackground': canvas, 'breadcrumb.background': canvas, 'breadcrumb.foreground': muted,
		'tab.activeBackground': canvas, 'tab.inactiveBackground': chrome, 'tab.border': line,
		'tab.activeForeground': text, 'tab.inactiveForeground': muted, 'tab.activeBorderTop': '#00000000',
		'panel.background': chrome, 'panel.border': line, 'panelTitle.activeForeground': text,
		'panelTitle.inactiveForeground': secondary, 'panelTitle.activeBorder': '#00000000',
		'terminal.background': chrome, 'terminal.foreground': text, 'terminal.border': line,
		'terminalCursor.foreground': accent, 'terminal.selectionBackground': accent + '35',
		'statusBar.background': chrome, 'statusBar.noFolderBackground': chrome, 'statusBar.foreground': muted,
		'statusBar.border': line, 'statusBar.noFolderBorder': line, 'statusBar.debuggingBackground': selected,
		'input.background': control, 'input.foreground': text, 'input.border': border, 'input.placeholderForeground': muted,
		'button.background': accent, 'button.foreground': canvas, 'button.secondaryBackground': control,
		'button.secondaryForeground': text, 'button.secondaryHoverBackground': selected,
		'dropdown.background': control, 'dropdown.foreground': text, 'dropdown.border': border, 'dropdown.listBackground': chrome,
		'checkbox.background': control, 'checkbox.foreground': text, 'checkbox.border': border,
		'settings.headerForeground': text, 'settings.headerBorder': line, 'settings.rowHoverBackground': control,
		'settings.focusedRowBackground': control, 'settings.focusedRowBorder': border,
		'settings.textInputBackground': control, 'settings.textInputBorder': border, 'settings.dropdownBackground': control,
		'quickInput.background': canvas, 'quickInput.foreground': text, 'quickInputList.focusBackground': selected,
		'editorWidget.background': canvas, 'editorWidget.border': line, 'widget.border': line,
		'notifications.background': canvas, 'notifications.foreground': text, 'notificationCenterHeader.background': chrome,
		'notificationCenter.border': line, 'notificationToast.border': line, 'toolbar.hoverBackground': control
	};
}
