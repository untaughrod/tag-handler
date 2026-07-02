import {
	App,
	Editor,
	MarkdownView,
	Plugin,
	PluginSettingTab,
	Setting,
	debounce,
	TFile,
	Notice,
} from 'obsidian';

interface KeywordTagPair {
	keyword: string;
	tag: string;
}

interface AutoTagSettings {
	keywordPairs: KeywordTagPair[];
}

const DEFAULT_SETTINGS: AutoTagSettings = {
	keywordPairs: [
		{ keyword: 'shower', tag: 'routine' },
		{ keyword: 'coffee', tag: 'morning' },
	],
};

export default class AutoTagPlugin extends Plugin {
	settings!: AutoTagSettings; // Definitively assigned via initializer
	parsedKeywords: Map<string, string> = new Map();

	async onload() {
		await this.loadSettings();
		this.parseKeywords();

		this.addSettingTab(new AutoTagSettingTab(this.app, this));

		// Explicitly cast or handle the MarkdownView type for the debouncer
		const debouncedCheck = debounce(
			(editor: Editor, view: MarkdownView) => {
				this.checkEditorForKeywords(editor, view);
			},
			1500,
			true,
		);

		this.registerEvent(
			this.app.workspace.on('editor-change', (editor, info) => {
				// Ensure we only pass this if it's a true MarkdownView instance
				if (info instanceof MarkdownView) {
					debouncedCheck(editor, info);
				}
			}),
		);
	}

	parseKeywords() {
		this.parsedKeywords.clear();
		for (const pair of this.settings.keywordPairs) {
			const keyword = pair.keyword.trim();
			const tag = pair.tag.trim();

			if (keyword && tag) {
				const cleanTag = tag.startsWith('#') ? tag.substring(1) : tag;
				this.parsedKeywords.set(keyword.toLowerCase(), cleanTag);
			}
		}
	}

	async checkEditorForKeywords(editor: Editor, view: MarkdownView) {
		const file = view.file;
		if (!file) return;

		const text = editor.getValue().toLowerCase();
		const tagsToAdd: string[] = [];

		for (const [keyword, tag] of this.parsedKeywords.entries()) {
			const regex = new RegExp(`\\b${keyword}\\b`, 'i');
			if (regex.test(text)) {
				tagsToAdd.push(tag);
			}
		}

		if (tagsToAdd.length > 0) {
			await this.addTagsToFrontmatter(file, tagsToAdd);
		}
	}

	async addTagsToFrontmatter(file: TFile, newTags: string[]) {
		await this.app.fileManager.processFrontMatter(file, (frontmatter) => {
			if (!frontmatter.tags) {
				frontmatter.tags = [];
			}

			let currentTags: string[] = [];
			if (Array.isArray(frontmatter.tags)) {
				currentTags = frontmatter.tags;
			} else if (typeof frontmatter.tags === 'string') {
				currentTags = frontmatter.tags
					.split(',')
					.map((t: string) => t.trim());
			}

			let changed = false;

			for (const tag of newTags) {
				if (!currentTags.includes(tag)) {
					currentTags.push(tag);
					changed = true;
				}
			}

			if (changed) {
				frontmatter.tags = currentTags;
				new Notice('Note tags updated with Tag Handler plugin.');
			}
		});
	}

	async loadSettings() {
		this.settings = Object.assign(
			{},
			DEFAULT_SETTINGS,
			await this.loadData(),
		);
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}
}

class AutoTagSettingTab extends PluginSettingTab {
	plugin: AutoTagPlugin;

	constructor(app: App, plugin: AutoTagPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		containerEl.createEl('h2', { text: 'Tag Handler Settings' });
		containerEl.createEl('p', {
			text: 'Define your keywords and the tags they should trigger.',
			cls: 'setting-item-description',
		});

		// Use safe optional chaining (?.) to prevent undefined object property errors
		this.plugin.settings.keywordPairs?.forEach((pair, index) => {
			const settingRow = new Setting(containerEl)
				.addText((text) =>
					text
						.setPlaceholder('Keyword (e.g. shower)')
						.setValue(pair.keyword)
						.onChange(async (value) => {
							if (this.plugin.settings.keywordPairs[index]) {
								this.plugin.settings.keywordPairs[
									index
								].keyword = value;
								await this.plugin.saveSettings();
								this.plugin.parseKeywords();
							}
						}),
				)
				.addText((text) =>
					text
						.setPlaceholder('Tag (e.g. routine)')
						.setValue(pair.tag)
						.onChange(async (value) => {
							if (this.plugin.settings.keywordPairs[index]) {
								this.plugin.settings.keywordPairs[index].tag =
									value;
								await this.plugin.saveSettings();
								this.plugin.parseKeywords();
							}
						}),
				)
				.addExtraButton((btn) =>
					btn
						.setIcon('trash')
						.setTooltip('Delete this mapping')
						.onClick(async () => {
							this.plugin.settings.keywordPairs.splice(index, 1);
							await this.plugin.saveSettings();
							this.plugin.parseKeywords();
							this.display();
						}),
				);

			settingRow.infoEl.remove();
		});

		new Setting(containerEl).addButton((btn) =>
			btn
				.setButtonText('+ Add new mapping')
				.setCta()
				.onClick(async () => {
					if (!this.plugin.settings.keywordPairs) {
						this.plugin.settings.keywordPairs = [];
					}
					this.plugin.settings.keywordPairs.push({
						keyword: '',
						tag: '',
					});
					await this.plugin.saveSettings();
					this.display();
				}),
		);
	}
}
