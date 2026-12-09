import { CONFIG } from '../../modules/config.js';
import { settingsManager } from '../../modules/settings-manager.js';
import { archivistApi } from '../../services/archivist-api.js';
import {
  linkDocs,
  unlinkDocs,
  setLocationParent,
} from '../../modules/links/helpers.js';
import { Utils } from '../../modules/utils.js';

const V2 = foundry.applications.api;

class ArchivistBasePageSheetV2 extends V2.HandlebarsApplicationMixin(
  V2.DocumentSheetV2
) {
  constructor(options = {}) {
    super(options);
    // Track editing state for the Info section across page-based sheets
    this._editingInfo = false;
    // Global edit mode toggle (controls title + info editability)
    this._editMode = false;
    // Track the currently selected tab across renders
    this._activeTab = 'info';
  }
  static DEFAULT_OPTIONS = {
    ...super.DEFAULT_OPTIONS,
    id: 'archivist-page-sheet-{id}',
    classes: ['archivist-sync', 'archivist-v2-sheet'],
    sheetConfig: true,
    window: {
      ...super.DEFAULT_OPTIONS.window,
      icon: 'fa-solid fa-book',
      resizable: true,
    },
    position: { width: 800, height: 700 },
  };

  static PARTS = {
    form: { template: 'modules/archivist-sync/templates/sheets/base.hbs' },
  };

  static TABS = {
    archivist: {
      navSelector: '.archivist-nav',
      contentSelector: '.archivist-content',
      initial: 'info',
    },
  };

  _initializeApplicationOptions(options) {
    const o = super._initializeApplicationOptions?.(options) ?? options ?? {};
    // Ensure each instance renders to a unique element id without touching this.document too early
    let uid = null;
    try {
      uid = this.document?.uuid || this.document?.id || null;
    } catch (_) {
      uid = null;
    }
    // Fallback to any document passed via options (if present) or a random id
    uid =
      uid ||
      options?.document?.uuid ||
      options?.document?.id ||
      o.uniqueId ||
      foundry.utils.randomID();
    o.uniqueId = uid;
    return o;
  }

  async _prepareContext(_options) {
    console.log('[Archivist V2 Sheet] _prepareContext START', {
      editMode: this._editMode,
      editingInfo: this._editingInfo,
    });
    const entry = this.document;
    const flags = entry?.getFlag?.(CONFIG.MODULE_ID, 'archivist') || {};
    const sheetType = String(flags.sheetType || 'entry');
    const pages = entry?.pages?.contents || [];
    const page =
      pages.find((p) => {
        const pFlags = p.getFlag(CONFIG.MODULE_ID, 'archivist') || {};
        return pFlags.sheetType === sheetType;
      }) ||
      pages.find((p) => p.type === 'text') ||
      pages[0];
    const name = entry?.name || page?.name || '';
    let image = String(entry?.img || '').trim();
    try {
      const f = entry?.getFlag?.(CONFIG.MODULE_ID, 'archivist') || {};
      const st = String(f.sheetType || '').toLowerCase();
      // Prefer explicit archivist image flag if present
      if (!image) {
        const flagImg = String(f.image || '').trim();
        if (flagImg) image = flagImg;
      }
      if (!image && (st === 'pc' || st === 'npc' || st === 'creature' || st === 'character')) {
        const actorId = (f.foundryRefs?.actors || [])[0];
        const actor = actorId ? game.actors?.get?.(actorId) : null;
        if (actor?.img) image = String(actor.img).trim();
      } else if (!image && st === 'item') {
        const itemId = (f.foundryRefs?.items || [])[0];
        const itm = itemId ? game.items?.get?.(itemId) : null;
        if (itm?.img) image = String(itm.img).trim();
      } else if (!image && st === 'location') {
        const sceneId = (f.foundryRefs?.scenes || [])[0];
        const scene = sceneId ? game.scenes?.get?.(sceneId) : null;
        const sc = scene?.thumbnail || scene?.img || '';
        if (sc) image = String(sc).trim();
      }
      // Hub fallback removed
      // Final fallback: Foundry default icons per sheet type
      if (!image) {
        if (st === 'creature') image = 'modules/archivist-sync/assets/icons/creature.svg';
        else if (st === 'pc' || st === 'npc' || st === 'character')
          image = 'icons/svg/mystery-man.svg';
        else if (st === 'item') image = 'icons/svg/item-bag.svg';
        else if (st === 'location') image = 'icons/svg/mountain.svg';
        else if (st === 'faction') image = 'icons/svg/village.svg';
      }
    } catch (_) {}
    const htmlContent = this._getInfoHtml(page);
    const rawContent = page?.text?.content || '';
    const pageUuid = page?.uuid || '';
    const gmNotes = String(flags.gmNotes || '').trim();
    const isGM = game.user?.isGM || false;
    // Edit mode controls whether info/title are editable
    this._editingInfo = !!this._editMode;
    // Recap/session date support
    let sessionDate = '';
    let sessionDateFormatted = '';
    let sessionDateInput = '';
    try {
      const pFlags = page?.getFlag?.(CONFIG.MODULE_ID, 'sessionDate') || '';
      const eFlags = entry?.getFlag?.(CONFIG.MODULE_ID, 'sessionDate') || '';
      sessionDate = String(pFlags || eFlags || '').trim();
      if (sessionDate) {
        // Use yyyy-MM-dd for <input type="date">
        sessionDateInput = sessionDate.slice(0, 10);
        // Format for display (matching Archivist Hub format)
        try {
          const d = new Date(sessionDate);
          if (!isNaN(d.getTime())) {
            sessionDateFormatted = d.toLocaleDateString('en-US', {
              year: 'numeric',
              month: '2-digit',
              day: '2-digit',
            });
          }
        } catch (_) {}
      }
    } catch (_) {}
    const result = {
      setup: {
        sheetType,
        name,
        image,
        editingInfo: !!this._editingInfo,
        pageUuid,
        rawContent,
        gmNotes,
        isGM,
        sessionDate: sessionDateFormatted,
        sessionDateInput,
      },
      htmlContent,
    };
    console.log('[Archivist V2 Sheet] _prepareContext END', {
      editMode: this._editMode,
      editingInfo: result.setup.editingInfo,
      sheetType: result.setup.sheetType,
    });
    return result;
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    try {
      const root = this.element;
      const content = root.querySelector('.archivist-content') || root;
      const isGM = !!game.user?.isGM;
      if (isGM) {
        content.classList.add('archivist-dropzone');
        content.addEventListener('drop', (ev) => this._onArchivistDrop(ev));
        content.addEventListener('dragover', (ev) => ev.preventDefault());
      }

      // Hide GM Notes tab from non-GMs
      if (!game.user?.isGM) {
        const notesTabLink = root.querySelector(
          '.archivist-nav .item[data-tab="notes"]'
        );
        if (notesTabLink) notesTabLink.style.display = 'none';
      }

      // When in edit mode, ensure ProseMirror editors are toggled on and hide their own Save buttons
      try {
        if (this._editingInfo) {
          root.querySelectorAll('prose-mirror').forEach((pm) => {
            try {
              if (!pm.hasAttribute('toggled')) pm.setAttribute('toggled', '');
              // Nudge activation: simulate a click/focus after render
              setTimeout(() => {
                try {
                  pm.dispatchEvent(
                    new MouseEvent('click', { bubbles: true, cancelable: true })
                  );
                } catch (_) {}
                try {
                  pm.focus?.();
                } catch (_) {}
              }, 0);
            } catch (_) {}
          });
          // Hide per-editor save buttons to avoid UX confusion
          root
            .querySelectorAll(
              '.pm-menu [data-action="save"], .prosemirror [data-action="save"], .ProseMirror-menu [data-action="save"]'
            )
            .forEach((btn) => {
              btn.style.display = 'none';
            });
        }
      } catch (_) {}

      // In-sheet Edit Mode toggle (GM-only)
      if (game.user?.isGM) {
        try {
          const toggleBtn = root.querySelector(
            '[data-action="toggle-edit-mode"]'
          );
          console.log(
            '[Archivist V2 Sheet] Edit toggle button found:',
            !!toggleBtn
          );
          if (toggleBtn && !toggleBtn.dataset.bound) {
            toggleBtn.addEventListener('click', (ev) => {
              console.log('[Archivist V2 Sheet] Edit toggle button CLICKED');
              ev.preventDefault();
              ev.stopPropagation();
              this._toggleEditMode();
            });
            toggleBtn.dataset.bound = 'true';
            console.log(
              '[Archivist V2 Sheet] Edit toggle button listener bound'
            );
          }
          const visBtn = root.querySelector(
            '[data-action="toggle-visibility"]'
          );
          if (visBtn && !visBtn.dataset.bound) {
            visBtn.addEventListener('click', async (ev) => {
              ev.preventDefault();
              ev.stopPropagation();
              try {
                const OBS = CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER;
                const NON = CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE;
                const cur = Number(this.document?.ownership?.default ?? NON);
                const next = cur >= OBS ? NON : OBS;
                await this.document.update({ ownership: { default: next } });
                const i = visBtn.querySelector('i');
                if (i)
                  i.className =
                    next >= OBS ? 'fa-solid fa-eye' : 'fa-solid fa-eye-slash';
              } catch (_) {}
            });
            visBtn.dataset.bound = 'true';
            // Compact icon sizing
            try {
              visBtn.style.width = '16px';
              visBtn.style.height = '16px';
            } catch (_) {}
          }
          const uploadBtn = root.querySelector(
            '[data-action="upload-local-image"]'
          );
          if (uploadBtn && !uploadBtn.dataset.bound) {
            uploadBtn.addEventListener('click', (ev) => {
              ev.preventDefault();
              ev.stopPropagation();
              this._onUploadLocalImage();
            });
            uploadBtn.dataset.bound = 'true';
          }
        } catch (_) {}
      }

      // Ensure tabs toggle
      try {
        const nav = root.querySelector('.archivist-nav');
        const tabs = root.querySelectorAll('.archivist-content .tab');
        const setActive = (id) => {
          root
            .querySelectorAll('.archivist-nav .item')
            .forEach((a) => a.classList.toggle('active', a.dataset.tab === id));
          tabs.forEach((s) =>
            s.classList.toggle('active', s.dataset.tab === id)
          );
        };
        // Prefer last known active tab; fall back to any pre-marked active or 'info'
        const initialTab =
          this._activeTab ||
          nav?.querySelector('.item.active')?.dataset.tab ||
          'info';
        setActive(initialTab);
        nav?.addEventListener('click', (ev) => {
          const a = ev.target?.closest?.('.item[data-tab]');
          if (!a) return;
          ev.preventDefault();
          this._activeTab = a.dataset.tab || 'info';
          setActive(this._activeTab);
        });
      } catch (_) {}

      // Card click handler - open linked sheet
      root.addEventListener('click', (ev) => {
        const card = ev.target?.closest?.('.archivist-card');
        if (!card) return;
        // Don't trigger if clicking on an action button
        if (ev.target?.closest?.('.actions')) return;
        ev.stopPropagation();
        ev.stopImmediatePropagation?.();
        ev.preventDefault();
        const aid = card.dataset.archivistId;
        if (!aid) return;
        const target = this._findPageOrEntryByArchivistId(aid);
        if (target) {
          const entry =
            target.documentName === 'JournalEntryPage' ? target.parent : target;
          entry?.sheet
            ?.render?.({ force: true })
            .then((app) => app?.bringToFront?.());
        }
      });

      // Handle GM Notes ProseMirror save events
      try {
        const gmNotesEditor = root.querySelector(
          'prose-mirror[name="gmNotes"]'
        );
        if (gmNotesEditor && game.user?.isGM) {
          if (gmNotesEditor.dataset.bound) return;
          gmNotesEditor.addEventListener('save', async (event) => {
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation?.();
            try {
              const value = Array.isArray(gmNotesEditor.value)
                ? gmNotesEditor.value[0]
                : gmNotesEditor.value;
              const flags = this._getArchivistFlags();
              flags.gmNotes = value || '';
              await this.document.setFlag(CONFIG.MODULE_ID, 'archivist', flags);
              ui.notifications?.info?.('GM notes saved');
            } catch (e) {
              console.warn('[Archivist Sync][V2] Save GM notes failed', e);
            }
          });
          gmNotesEditor.dataset.bound = 'true';
        }
      } catch (e) {
        console.warn('[Archivist Sync][V2] GM notes editor init failed', e);
      }

      // Unlink handler (GM-only)
      root.addEventListener('click', async (ev) => {
        const btn = ev.target?.closest?.('[data-action="unlink"]');
        if (!btn) return;
        if (!game.user?.isGM) return;
        ev.preventDefault();
        ev.stopPropagation(); // Prevent card click
        const bucket = btn.dataset.bucket;
        const aid = btn.dataset.archivistId || '';
        if (!bucket || !aid) return;
        const target = this._findPageOrEntryByArchivistId(aid);
        try {
          if (target) {
            await unlinkDocs(this.document, target, bucket);
            try {
              await this._renderLinkedGrids();
            } catch (_) {}
          } else {
            const flags = this._getArchivistFlags();
            const arr =
              (flags.archivistRefs && flags.archivistRefs[bucket]) || [];
            const next = arr.filter((x) => x !== aid);
            flags.archivistRefs = flags.archivistRefs || {};
            flags.archivistRefs[bucket] = next;
            await this.document.setFlag(CONFIG.MODULE_ID, 'archivist', flags);
            Hooks.callAll('ArchivistLinksUpdated', {
              ids: [this.document.id],
              bucket,
            });
            try {
              await this._renderLinkedGrids();
            } catch (_) {}
          }
          // After local unlink, also delete remote link(s) in Archivist
          try {
            const apiKey = settingsManager.getApiKey?.();
            const campaignId = settingsManager.getSelectedWorldId?.();
            const fromFlags = this._getArchivistFlags();
            const fromId = String(
              fromFlags.archivistId || this.document.id || ''
            );
            if (apiKey && campaignId && fromId && aid) {
              const list = await archivistApi.listLinksByFromId(
                apiKey,
                campaignId,
                fromId
              );
              const links = list?.success ? list.data || [] : [];
              const toDelete = links.filter(
                (l) => String(l?.to_id || l?.toId || '') === String(aid)
              );
              for (const L of toDelete) {
                const linkId = L?.id || L?._id || L?.link_id || L?.linkId;
                if (!linkId) continue;
                await archivistApi.deleteLink(
                  apiKey,
                  campaignId,
                  String(linkId)
                );
              }
            }
          } catch (_) {}
        } catch (e) {
          console.warn('[Archivist Sync][PageV2] unlink failed', e);
        }
      });

      // Journals tab: unlink local Foundry journals (supports entry id or page UUID)
      root.addEventListener('click', async (ev) => {
        try {
          const unlinkBtn = ev.target?.closest?.(
            '[data-action="unlink-foundry-journal"]'
          );
          if (unlinkBtn) {
            if (!game.user?.isGM) return;
            ev.preventDefault();
            ev.stopPropagation();
            const ref =
              unlinkBtn.dataset.journalRef || unlinkBtn.dataset.journalId;
            if (!ref) return;
            const flags = this._getArchivistFlags();
            const next = {
              ...(flags.foundryRefs || {
                actors: [],
                items: [],
                scenes: [],
                journals: [],
              }),
            };
            next.journals = (
              Array.isArray(next.journals) ? next.journals : []
            ).filter((x) => String(x) !== String(ref));
            await this.document.setFlag(CONFIG.MODULE_ID, 'archivist', {
              ...flags,
              foundryRefs: next,
            });
            try {
              await this._renderLinkedGrids();
            } catch (_) {}
            return;
          }
        } catch (_) {}
      });

      // Place on scene handler (for PC/NPC sheets) - bind once and guard re-entry
      if (!this._placeOnSceneHandlerBound) {
        root.addEventListener('click', async (ev) => {
          const btn = ev.target?.closest?.('[data-action="place-on-scene"]');
          if (!btn) return;
          if (!game.user?.isGM) return;
          ev.preventDefault();
          ev.stopPropagation();

          // In-flight guard: prevent duplicate placements from double-binding or rapid clicks
          if (this._placingOnScene || btn.dataset.placing === 'true') return;
          this._placingOnScene = true;
          btn.dataset.placing = 'true';

          try {
            // Ensure an active scene is available
            const scene = game.scenes?.active;
            if (!scene) {
              ui.notifications?.warn(
                'No active scene found. Please activate a scene first.'
              );
              return;
            }

            // Get the linked actor for this character
            const flags = this._getArchivistFlags();
            const actorId = (flags.foundryRefs?.actors || [])[0];
            const actor = actorId ? game.actors?.get?.(actorId) : null;

            if (!actor) {
              ui.notifications?.error(
                'No linked actor found for this character.'
              );
              return;
            }

            // Get token data from the actor
            const tokenData = await actor.getTokenDocument();

            // Find a suitable position on the scene (center of current view or scene center)
            const viewPos =
              canvas?.scene?.id === scene.id
                ? {
                    x: canvas.stage?.pivot?.x || scene.width / 2,
                    y: canvas.stage?.pivot?.y || scene.height / 2,
                  }
                : {
                    x: scene.width / 2,
                    y: scene.height / 2,
                  };

            // Create the token on the scene
            const [token] = await scene.createEmbeddedDocuments('Token', [
              {
                ...tokenData.toObject(),
                x: viewPos.x - (tokenData.width * scene.grid.size) / 2,
                y: viewPos.y - (tokenData.height * scene.grid.size) / 2,
              },
            ]);

            ui.notifications?.info(
              `${actor.name} has been placed on the scene.`
            );

            // Optionally pan to the token if on the active scene
            if (canvas?.scene?.id === scene.id && token) {
              canvas.animatePan({ x: token.x, y: token.y, duration: 250 });
            }
          } catch (e) {
            console.error('[Archivist Sync][PageV2] place-on-scene failed', e);
            ui.notifications?.error('Failed to place token on scene.');
          } finally {
            this._placingOnScene = false;
            try {
              delete btn.dataset.placing;
            } catch (_) {}
          }
        });
        this._placeOnSceneHandlerBound = true;
      }

      // No dblclick toggle while editing; editor is enabled by default

      // ProseMirror save handling for Info editors
      try {
        root.querySelectorAll('prose-mirror').forEach((editor) => {
          if (editor.dataset.bound) return;
          if (!game.user?.isGM) {
            editor.setAttribute('disabled', 'true');
            editor.contentEditable = 'false';
            return;
          }
          editor.addEventListener('save', async (event) => {
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation?.();
            try {
              const entry = this.document;
              const pages = entry?.pages?.contents || [];
              const page = pages.find((p) => p.type === 'text') || pages[0];
              if (!page) return;
              const value = Array.isArray(editor.value)
                ? editor.value[0]
                : editor.value;
              const fmt = Number(page?.text?.format ?? 0);
              if (fmt === 2) {
                const md = Utils.toMarkdownIfHtml(String(value || ''));
                await page.update({ 'text.markdown': md, 'text.format': 2 });
              } else {
                const html = String(value || '');
                await page.update({ 'text.content': html, 'text.format': 1 });
              }
              // keep editor open by default
              this.render(false);
            } catch (e) {
              console.warn(
                '[Archivist Sync][PageV2] ProseMirror save failed',
                e
              );
            }
          });
          editor.dataset.bound = 'true';
        });
      } catch (_) {}

      // Character/Item: specific drop targets for linking Foundry Actor/Item
      try {
        const actorTarget = root.querySelector('[data-drop="actor"]');
        if (actorTarget) {
          if (!game.user?.isGM) {
            actorTarget.style.pointerEvents = 'none';
          } else {
            actorTarget.addEventListener('dragover', (ev) =>
              ev.preventDefault()
            );
            actorTarget.addEventListener('drop', async (ev) => {
              ev.preventDefault();
              try {
                const dataStr = ev.dataTransfer?.getData('text/plain') || '';
                const data = dataStr ? JSON.parse(dataStr) : null;
                const uuid = data?.uuid || data?.data?.uuid || data?.text;
                const doc = uuid ? await fromUuid(uuid) : null;
                if (doc?.documentName !== 'Actor') return;
                const flags = this._getArchivistFlags();
                flags.foundryRefs = flags.foundryRefs || {
                  actors: [],
                  items: [],
                  scenes: [],
                  journals: [],
                };
                const previousActorId = flags.foundryRefs.actors?.[0];
                flags.foundryRefs.actors = [doc.id];
                await this.document.setFlag(
                  CONFIG.MODULE_ID,
                  'archivist',
                  flags
                );
                const actorType = {
                  pc: 'PC',
                  npc: 'NPC',
                  creature: 'Creature',
                }[String(flags.sheetType || '').toLowerCase()];
                if (actorType) {
                  await doc.setFlag(CONFIG.MODULE_ID, 'archivistType', actorType);
                  if (flags.archivistId)
                    await doc.setFlag(CONFIG.MODULE_ID, 'archivistId', flags.archivistId);
                }
                if (previousActorId && previousActorId !== doc.id) {
                  const previousActor = game.actors?.get?.(previousActorId);
                  await Utils.clearActorArchivistLink(previousActor, flags.archivistId);
                }
                ui.notifications?.info?.('Linked actor to character');
                this.render(false);
              } catch (e) {
                console.warn('[Archivist Sync][V2] Actor drop failed', e);
              }
            });
          }
        }

        const itemTarget = root.querySelector('[data-drop="item"]');
        if (itemTarget) {
          if (!game.user?.isGM) {
            itemTarget.style.pointerEvents = 'none';
          } else {
            itemTarget.addEventListener('dragover', (ev) =>
              ev.preventDefault()
            );
            itemTarget.addEventListener('drop', async (ev) => {
              ev.preventDefault();
              try {
                const dataStr = ev.dataTransfer?.getData('text/plain') || '';
                const data = dataStr ? JSON.parse(dataStr) : null;
                const uuid = data?.uuid || data?.data?.uuid || data?.text;
                const doc = uuid ? await fromUuid(uuid) : null;
                if (doc?.documentName !== 'Item') return;
                const flags = this._getArchivistFlags();
                flags.foundryRefs = flags.foundryRefs || {
                  actors: [],
                  items: [],
                  scenes: [],
                  journals: [],
                };
                flags.foundryRefs.items = [doc.id];
                await this.document.setFlag(
                  CONFIG.MODULE_ID,
                  'archivist',
                  flags
                );
                ui.notifications?.info?.('Linked item to sheet');
                this.render(false);
              } catch (e) {
                console.warn('[Archivist Sync][V2] Item drop failed', e);
              }
            });
          }
        }
      } catch (_) {}
    } catch (e) {
      console.warn('[Archivist Sync][PageV2] _onRender failed', e);
    }
    try {
      // Awaited so Foundry's render pipeline (which awaits _onRender) doesn't
      // consider the sheet "done" until tab counts/cards are actually set.
      // Previously these were fire-and-forget: opening a sheet by clicking a
      // card in another custom sheet (vs. opening it fresh from the Journal
      // Directory) could resolve .render()'s promise — and any .then() chained
      // on it, e.g. bringToFront() — before this finished, leaving some tabs
      // populated with cards but never getting their (N) count set.
      if (typeof this._renderLinkedGrids === 'function')
        await this._renderLinkedGrids();
      if (typeof this._renderActorItemCards === 'function')
        await this._renderActorItemCards();
      if (typeof this._renderRelatedQuests === 'function')
        await this._renderRelatedQuests();
    } catch (_) {}
  }

  /**
   * Populate a read-only "Quests" tab with quests that reference this entity.
   * The Archivist API has no reverse-lookup endpoint for "quests referencing X",
   * so this fetches the quest list and filters client-side by relatedEntityRefs.
   * Quest is the source of truth for the relationship; edit/unlink from the
   * Quest sheet itself, not from here.
   */
  async _renderRelatedQuests() {
    const grid = this.element?.querySelector?.(
      '.tab[data-tab="quests"] .archivist-grid'
    );
    if (!grid) return;
    const flags = this._getArchivistFlags();
    const sheetType = String(flags.sheetType || '').toLowerCase();
    const entityType = { pc: 'character', npc: 'character', creature: 'character', character: 'character', faction: 'faction', location: 'location', item: 'item' }[sheetType];
    const archivistId = String(flags.archivistId || '');
    if (!entityType || !archivistId) {
      grid.innerHTML = '<span class="quest-empty-state">None</span>';
      return;
    }
    const seq = (this._rqSeq = (this._rqSeq || 0) + 1);
    let quests = [];
    try {
      quests = await ArchivistBasePageSheetV2._loadQuestsCached();
    } catch (_) {
      quests = [];
    }
    if (this._rqSeq !== seq) return; // superseded by a later render
    const hideByOwnership = settingsManager.getHideByOwnership?.();
    const canSee = (doc) =>
      !hideByOwnership ||
      game.user?.isGM ||
      doc?.testUserPermission?.(game.user, 'OBSERVED');
    const matches = quests.filter((q) =>
      (Array.isArray(q.relatedEntityRefs) ? q.relatedEntityRefs : []).some(
        (r) =>
          String(r.entityType).toLowerCase() === entityType &&
          String(r.entityId) === archivistId
      )
    );
    const visibleMatches = matches.filter((q) => {
      const questJournal = this._findPageOrEntryByArchivistId(String(q.id));
      if (!questJournal) return !hideByOwnership || game.user?.isGM;
      const doc =
        questJournal.documentName === 'JournalEntryPage'
          ? questJournal.parent
          : questJournal;
      return canSee(doc);
    });
    grid.innerHTML = '';
    if (!visibleMatches.length) {
      grid.innerHTML = '<span class="quest-empty-state">None</span>';
      return;
    }
    for (const q of visibleMatches) {
      const questJournal = this._findPageOrEntryByArchivistId(String(q.id));
      const name = q.questName || 'Quest';
      const card = document.createElement('div');
      card.className = 'archivist-card';
      card.dataset.archivistId = String(q.id);
      card.innerHTML = `<img src="icons/svg/scroll.svg" alt=""/><span class="name">${foundry.utils.escapeHTML(name)}</span>`;
      if (questJournal) {
        card.addEventListener('click', () => {
          const doc =
            questJournal.documentName === 'JournalEntryPage'
              ? questJournal.parent
              : questJournal;
          doc?.sheet?.render?.(true);
        });
      }
      grid.appendChild(card);
    }
    const nav = this.element?.querySelector?.(
      '.archivist-nav [data-tab="quests"]'
    );
    if (nav) {
      const base = nav.dataset._label || nav.textContent || 'Quests';
      if (!nav.dataset._label) nav.dataset._label = base;
      nav.textContent =
        visibleMatches.length > 0 ? `${base} (${visibleMatches.length})` : base;
    }
  }

  /** Drop cached quest list after any local quest mutation. */
  static _invalidateQuestsCache() {
    ArchivistBasePageSheetV2._questsCache = null;
  }

  /** Short-lived cache so opening several sheets at once doesn't re-fetch listQuests repeatedly. */
  static async _loadQuestsCached() {
    const now = Date.now();
    const cache = ArchivistBasePageSheetV2._questsCache;
    if (cache && now - cache.at < 5000) return cache.data;
    const apiKey = settingsManager.getApiKey?.();
    const campaignId = settingsManager.getSelectedWorldId?.();
    if (!apiKey || !campaignId) return [];
    const result = await archivistApi.listQuests(apiKey, campaignId);
    const raw = result?.success ? result.data || [] : [];
    // listQuests() doesn't normalize each row; the API's casing for quest
    // fields is inconsistent between endpoints, so route through the same
    // camelCase/snake_case-tolerant normalizer used by get/create/updateQuest.
    const data = raw.map((q) => archivistApi._normalizeQuestResponse(q));
    ArchivistBasePageSheetV2._questsCache = { at: now, data };
    return data;
  }

  async _toggleEditMode() {
    console.log(
      '[Archivist V2 Sheet] _toggleEditMode called, current editMode:',
      this._editMode
    );
    if (!this._editMode) {
      // Enter edit mode: suppress realtime API writes until commit
      console.log('[Archivist V2 Sheet] Entering edit mode...');
      try {
        settingsManager.suppressRealtimeSync?.();
      } catch (_) {}
      this._editMode = true;
      this._editingInfo = true;
      console.log('[Archivist V2 Sheet] Edit mode enabled, calling render...');
      await this.render({ force: true });
      console.log('[Archivist V2 Sheet] Render complete (edit mode ON)');
      return;
    }
    // Leaving edit mode: commit local + remote changes
    try {
      console.log('[Archivist V2 Sheet] Leaving edit mode, committing...');
      await this._commitEdits();
      console.log('[Archivist V2 Sheet] Commit complete');
    } catch (e) {
      console.warn('[Archivist Sync][V2] commit: failed', e);
    } finally {
      this._editMode = false;
      this._editingInfo = false;
      console.log('[Archivist V2 Sheet] Edit mode disabled, calling render...');
      try {
        settingsManager.resumeRealtimeSync?.();
      } catch (_) {}
      await this.render({ force: true });
      console.log('[Archivist V2 Sheet] Render complete (edit mode OFF)');
    }
  }

  /**
   * Persist edits made while in edit mode and PATCH Archivist API.
   */
  async _commitEdits() {
    console.log('[Archivist V2 Sheet] _commitEdits START');
    const entry = this.document;
    if (!entry) return;
    const flags = this._getArchivistFlags();
    const sheetType = String(flags.sheetType || 'entry').toLowerCase();
    const apiKey = settingsManager.getApiKey?.();
    const campaignId = settingsManager.getSelectedWorldId?.();
    const archivistId = String(flags.archivistId || '');

    // Read title input (if present) and update local document
    try {
      const titleInput = this.element?.querySelector?.(
        '.archivist-title-input'
      );
      console.log(
        '[Archivist V2 Sheet] Title input found:',
        !!titleInput,
        titleInput?.value
      );
      if (titleInput) {
        const next = String(titleInput.value || '').trim();
        if (next && next !== entry.name) {
          console.log('[Archivist V2 Sheet] Updating title:', next);
          await entry.update({ name: next });
        }
      }
    } catch (_) {}

    // Resolve the primary text page for the Info tab
    const pages = entry?.pages?.contents || [];
    const infoPage =
      pages.find((p) => {
        try {
          const pFlags = p.getFlag(CONFIG.MODULE_ID, 'archivist') || {};
          return pFlags.sheetType === (flags.sheetType || 'entry');
        } catch (_) {
          return false;
        }
      }) ||
      pages.find((p) => p.type === 'text') ||
      pages[0] ||
      null;

    // Pull current editor content (unsaved) and update local page
    let html = '';
    let htmlRead = false;
    try {
      const root = this.element;
      const textarea = root?.querySelector?.(
        'textarea.archivist-info-textarea'
      );
      if (textarea) {
        html = String(textarea.value || '');
        htmlRead = true;
        console.log(
          '[Archivist V2 Sheet] Textarea content length:',
          html.length
        );
      } else {
        // Try multiple selectors to support both tabbed sheets and Recap layout
        const editor =
          root?.querySelector?.(
            'prose-mirror[name="text.content"], prose-mirror[data-action="prose-editor"], section.tab[data-tab="info"] prose-mirror, .recap-body-editor prose-mirror, prose-mirror'
          ) || null;
        console.log('[Archivist V2 Sheet] ProseMirror editor found:', !!editor);
        if (editor) {
          const value = Array.isArray(editor.value)
            ? editor.value[0]
            : editor.value;
          html = String(value || '');
          htmlRead = true;
          console.log(
            '[Archivist V2 Sheet] Editor content length:',
            html.length
          );
        }
      }
      if (infoPage && htmlRead) {
        const fmt = Number(infoPage?.text?.format ?? 0);
        console.log('[Archivist V2 Sheet] Updating page content');
        if (fmt === 2) {
          const md = Utils.toMarkdownIfHtml(String(html || ''));
          await infoPage.update({ 'text.markdown': md, 'text.format': 2 });
        } else {
          await infoPage.update({
            'text.content': String(html || ''),
            'text.format': 1,
          });
        }
      }
    } catch (e) {
      console.warn(
        '[Archivist Sync][V2] commit: failed updating page content',
        e
      );
    }

    // Recap session date input handling (also usable as plain string input)
    let sessionDate = '';
    if (sheetType === 'recap' || sheetType === 'session') {
      try {
        const dateEl = this.element?.querySelector?.('.recap-date-input');
        console.log(
          '[Archivist V2 Sheet] Recap date input found:',
          !!dateEl,
          dateEl?.value
        );
        if (dateEl) sessionDate = String(dateEl.value || '').trim();
        if (sessionDate) {
          // Recombine with original time part if present
          let originalIso = '';
          try {
            const pFlags =
              infoPage?.getFlag?.(CONFIG.MODULE_ID, 'sessionDate') || '';
            const eFlags =
              entry?.getFlag?.(CONFIG.MODULE_ID, 'sessionDate') || '';
            originalIso = String(pFlags || eFlags || '').trim();
          } catch (_) {}
          const originalTime = originalIso.includes('T')
            ? originalIso.split('T')[1]
            : '00:00:00';
          const recombined = `${sessionDate}T${originalTime}`;
          // Write both page and entry flags for robustness
          try {
            await infoPage?.setFlag?.(
              CONFIG.MODULE_ID,
              'sessionDate',
              recombined
            );
          } catch (_) {}
          try {
            await entry?.setFlag?.(CONFIG.MODULE_ID, 'sessionDate', recombined);
          } catch (_) {}
        }
      } catch (_) {}
    }

    // Remote PATCH on toggle-off (if configured and id present)
    try {
      console.log('[Archivist V2 Sheet] Remote sync check:', {
        apiKey: !!apiKey,
        campaignId: !!campaignId,
        archivistId: !!archivistId,
        sheetType,
      });
      if (!apiKey || !campaignId || !archivistId) return;
      const nameNow = entry.name;
      let result;
      if (
        sheetType === 'pc' ||
        sheetType === 'npc' ||
        sheetType === 'creature' ||
        sheetType === 'character'
      ) {
        console.log('[Archivist V2 Sheet] Syncing Character to API');
        result = await archivistApi.updateCharacter(apiKey, archivistId, {
          character_name: nameNow,
          description: html || undefined,
        });
        if (!result.success && result.isDescriptionTooLong) {
          ui.notifications?.error?.(
            `Failed to save ${result.entityName || nameNow}: Description exceeds the maximum length of 10,000 characters. Please shorten the description and try again.`,
            { permanent: true }
          );
          return;
        }
      } else if (sheetType === 'item') {
        console.log('[Archivist V2 Sheet] Syncing Item to API');
        result = await archivistApi.updateItem(apiKey, archivistId, {
          name: nameNow,
          description: html || undefined,
        });
        if (!result.success && result.isDescriptionTooLong) {
          ui.notifications?.error?.(
            `Failed to save ${result.entityName || nameNow}: Description exceeds the maximum length of 10,000 characters. Please shorten the description and try again.`,
            { permanent: true }
          );
          return;
        }
      } else if (sheetType === 'location') {
        console.log('[Archivist V2 Sheet] Syncing Location to API');
        result = await archivistApi.updateLocation(apiKey, archivistId, {
          name: nameNow,
          description: html || undefined,
        });
        if (!result.success && result.isDescriptionTooLong) {
          ui.notifications?.error?.(
            `Failed to save ${result.entityName || nameNow}: Description exceeds the maximum length of 10,000 characters. Please shorten the description and try again.`,
            { permanent: true }
          );
          return;
        }
      } else if (sheetType === 'faction') {
        console.log('[Archivist V2 Sheet] Syncing Faction to API');
        result = await archivistApi.updateFaction(apiKey, archivistId, {
          name: nameNow,
          description: html || undefined,
        });
        if (!result.success && result.isDescriptionTooLong) {
          ui.notifications?.error?.(
            `Failed to save ${result.entityName || nameNow}: Description exceeds the maximum length of 10,000 characters. Please shorten the description and try again.`,
            { permanent: true }
          );
          return;
        }
      } else if (sheetType === 'recap' || sheetType === 'session') {
        console.log('[Archivist V2 Sheet] Syncing Recap/Session to API');
        // The summary is converted here, so the API layer must not parse the
        // Markdown as HTML again.
        const payload = Utils.markMarkdownPayload({ title: nameNow });
        // Only include summary if we actually read editor content this cycle
        if (htmlRead) payload.summary = Utils.toMarkdownIfHtml(String(html || ''));
        if (sessionDate) {
          // Send full ISO (with time) using flags value if available
          let fullIso = '';
          try {
            const pFlags =
              infoPage?.getFlag?.(CONFIG.MODULE_ID, 'sessionDate') || '';
            const eFlags =
              entry?.getFlag?.(CONFIG.MODULE_ID, 'sessionDate') || '';
            fullIso = String(pFlags || eFlags || '').trim();
          } catch (_) {}
          payload.session_date = fullIso || `${sessionDate}T00:00:00`;
        }
        await archivistApi.updateSession(apiKey, archivistId, payload);
      } else if (sheetType === 'quest') {
        ArchivistBasePageSheetV2._invalidateQuestsCache();
        console.log('[Archivist V2 Sheet] Syncing Quest to API');
        const root = this.element;
        const readVal = (sel) =>
          String(root?.querySelector?.(sel)?.value ?? '').trim();
        const readObjectives = () => {
          const items = [];
          root.querySelectorAll('[data-obj-index]').forEach((li) => {
            const text = String(
              li.querySelector('.quest-objective-text-input')?.value ?? ''
            ).trim();
            const status = String(
              li.querySelector('.quest-objective-status-select')?.value ??
                'pending'
            );
            items.push({ text, status });
          });
          return items;
        };
        const objectivesFromForm = readObjectives();
        const payload = {
          questName: nameNow,
          questGiver: readVal('.quest-giver-input'),
          questCategory: readVal('.quest-category-select') || 'n/a',
          status: readVal('.quest-status-select') || 'planned',
          successDefinition: readVal('.quest-success-input'),
          failureConditions: readVal('.quest-failure-input'),
          nextAction: readVal('.quest-next-action-input'),
          resolution: readVal('.quest-resolution-input'),
          objectives: objectivesFromForm,
        };
        result = await archivistApi.updateQuest(apiKey, archivistId, payload);
        if (result?.success !== false) {
          const data = result?.data || {};
          const nextQuestData = {
            ...(flags.questData || {}),
            questName: data.questName || payload.questName || nameNow,
            questGiver: data.questGiver ?? payload.questGiver ?? '',
            questCategory: data.questCategory ?? payload.questCategory ?? 'n/a',
            status: data.status ?? payload.status ?? 'planned',
            successDefinition:
              data.successDefinition ?? payload.successDefinition ?? '',
            failureConditions:
              data.failureConditions ?? payload.failureConditions ?? '',
            nextAction: data.nextAction ?? payload.nextAction ?? '',
            resolution: data.resolution ?? payload.resolution ?? '',
            objectives: objectivesFromForm.length
              ? objectivesFromForm
              : Array.isArray(data.objectives)
                ? data.objectives
                : flags.questData?.objectives || [],
          };
          await entry.setFlag(CONFIG.MODULE_ID, 'archivist', {
            ...flags,
            questData: nextQuestData,
          });
        }
      } else if (sheetType === 'journal') {
        console.log('[Archivist V2 Sheet] Syncing Journal to API');
        // The content is converted here, so the API layer must not parse the
        // Markdown as HTML again.
        const payload = Utils.markMarkdownPayload({
          id: archivistId,
          title: nameNow,
        });
        if (htmlRead) {
          payload.content = Utils.toMarkdownIfHtml(String(html || ''));
        }
        result = await archivistApi.updateJournal(apiKey, payload);
        if (result && !result.success && result.isDescriptionTooLong) {
          ui.notifications?.error?.(
            `Failed to save ${result.entityName || nameNow}: Content exceeds the maximum allowed length. Please shorten the content and try again.`,
            { permanent: true }
          );
          return;
        }
      }
    } catch (e) {
      console.warn('[Archivist Sync][V2] commit: remote sync failed', e);
    }
    console.log('[Archivist V2 Sheet] _commitEdits END');
  }

  async _onArchivistDrop(event) {
    event.preventDefault();
    try {
      const dataStr = event.dataTransfer?.getData('text/plain') || '';
      if (!dataStr) return;
      const data = JSON.parse(dataStr);
      const uuid = data?.uuid || data?.data?.uuid || data?.text;
      if (!uuid) return;
      const dropped = await fromUuid(uuid);
      if (!dropped) return;

      // Ignore Recap sheets (Sessions) for generic linking
      const droppedFlags =
        dropped?.getFlag?.(CONFIG.MODULE_ID, 'archivist') ||
        dropped?.parent?.getFlag?.(CONFIG.MODULE_ID, 'archivist') ||
        {};
      const droppedType = String(droppedFlags.sheetType || '').toLowerCase();
      if (droppedType === 'recap' || droppedType === 'session') return;

      const targetFlags = this._getArchivistFlags();
      const targetType = String(targetFlags.sheetType || '').toLowerCase();
      if (targetType === 'recap' || targetType === 'session') return;

      // Quests can't participate in the generic /links API (the backend has no
      // ENTITY_CONFIG entry for Quest), so their relationships persist via
      // updateQuest's relatedEntityRefs instead. Quest is the single source of
      // truth for its own relationships; dropping a Quest onto another sheet
      // would create an orphaned/inconsistent write, so we block that instead.
      if (droppedType === 'quest' && targetType !== 'quest') {
        ui.notifications?.warn?.(
          'Link quests from the Quest sheet itself (drag the Character/Faction/Location/Item onto the Quest).'
        );
        return;
      }
      if (targetType === 'quest') {
        const bucket = this._bucketForDrop(dropped);
        if (!bucket || typeof this._linkQuestEntity !== 'function') return;
        if (!QuestPageSheetV2.BUCKET_TO_ENTITY_TYPE[bucket]) {
          ui.notifications?.warn?.(
            'Quests can only link to Characters, Factions, Locations, and Items.'
          );
          return;
        }
        if (dropped.documentName === 'Actor' || dropped.documentName === 'Item') {
          const aid = dropped.getFlag(CONFIG.MODULE_ID, 'archivistId');
          if (!aid) {
            ui.notifications?.warn?.(
              'Only Archivist-synced Actors/Items can be linked to a Quest.'
            );
            return;
          }
          await this._linkQuestEntity(bucket, String(aid), dropped.name);
          return;
        }
        const toDoc =
          dropped?.documentName === 'JournalEntryPage'
            ? dropped.parent
            : dropped?.documentName === 'JournalEntry'
              ? dropped
              : null;
        if (!toDoc) return;
        const toFlags = toDoc?.getFlag?.(CONFIG.MODULE_ID, 'archivist') || {};
        const toId = String(toFlags.archivistId || '');
        if (!toId) return;
        await this._linkQuestEntity(bucket, toId, toDoc.name);
        return;
      }

      const bucket = this._bucketForDrop(dropped);
      if (!bucket) return;

      if (dropped.documentName === 'Actor' || dropped.documentName === 'Item') {
        const flags = this._getArchivistFlags();
        flags.archivistRefs = flags.archivistRefs || {
          characters: [],
          items: [],
          entries: [],
          factions: [],
          locationsAssociative: [],
        };
        const aid = dropped.getFlag(CONFIG.MODULE_ID, 'archivistId');
        if (!aid) return;
        const arr = Array.isArray(flags.archivistRefs[bucket])
          ? flags.archivistRefs[bucket]
          : [];
        if (!arr.includes(aid)) arr.push(aid);
        flags.archivistRefs[bucket] = arr;
        await this.document.setFlag(CONFIG.MODULE_ID, 'archivist', flags);
      } else {
        // Prepare the target and dropped docs as JournalEntry-level documents
        const toDoc =
          dropped?.documentName === 'JournalEntryPage'
            ? dropped.parent
            : dropped?.documentName === 'JournalEntry'
              ? dropped
              : null;
        if (!toDoc) return;

        // If the dropped Journal is NOT an Archivist custom sheet, store a local Foundry link only
        try {
          const toFlags = toDoc?.getFlag?.(CONFIG.MODULE_ID, 'archivist') || {};
          const isArchivistSheet = !!toFlags.sheetType;
          if (!isArchivistSheet) {
            const flags = this._getArchivistFlags();
            flags.foundryRefs = flags.foundryRefs || {
              actors: [],
              items: [],
              scenes: [],
              journals: [],
            };
            const arr = Array.isArray(flags.foundryRefs.journals)
              ? flags.foundryRefs.journals.slice()
              : [];
            // Support storing JournalEntryPage UUIDs for page drops; otherwise store JournalEntry id
            const linkKey =
              dropped?.documentName === 'JournalEntryPage'
                ? String(dropped.uuid)
                : String(toDoc.id);
            if (!arr.includes(linkKey)) arr.push(linkKey);
            flags.foundryRefs.journals = arr;
            await this.document.setFlag(CONFIG.MODULE_ID, 'archivist', flags);
            try {
              await this._renderLinkedGrids();
            } catch (_) {}
            return; // Do not create Archivist API links for local Foundry journals
          }
        } catch (_) {}

        // Local link first
        await linkDocs(this.document, toDoc, bucket);
        // Partially refresh linked grids only; preserve active tab
        try {
          await this._renderLinkedGrids();
        } catch (_) {}

        // Then POST to Archivist API to persist the link using archivist IDs and canonical types
        try {
          const apiKey = settingsManager.getApiKey?.();
          const campaignId = settingsManager.getSelectedWorldId?.();
          const toFlags = toDoc?.getFlag?.(CONFIG.MODULE_ID, 'archivist') || {};
          const toId = String(toFlags.archivistId || '');
          const fromId = String(targetFlags.archivistId || '');
          if (apiKey && campaignId && toId && fromId) {
            const resolveType = (flags) => {
              const st = String(flags.sheetType || '').toLowerCase();
              if (st === 'character' || st === 'pc' || st === 'npc' || st === 'creature')
                return 'Character';
              if (st === 'item') return 'Item';
              if (st === 'location') return 'Location';
              if (st === 'faction') return 'Faction';
              return 'Entry';
            };
            const toType = resolveType(toFlags);
            const fromType = resolveType(targetFlags);
            // Alias is the dropped sheet name
            const alias = String(toDoc?.name || '').trim();
            await archivistApi.createLink(apiKey, campaignId, {
              to_id: toId,
              to_type: toType,
              from_id: fromId,
              from_type: fromType,
              alias,
              campaign_id: campaignId,
            });
          }
        } catch (_) {}
      }
    } catch (e) {
      console.warn('[Archivist Sync][PageV2] Drop failed', e);
    }
  }

  _bucketForDrop(doc) {
    const flags = this._getArchivistFlags();
    const sheetType = flags.sheetType || 'entry';
    const docName = doc?.documentName || doc?.constructor?.name || '';
    if (docName === 'Actor') return 'characters';
    if (docName === 'Item') return 'items';
    if (docName === 'JournalEntry' || docName === 'JournalEntryPage') {
      const dFlags =
        doc?.getFlag?.(CONFIG.MODULE_ID, 'archivist') ||
        doc?.parent?.getFlag?.(CONFIG.MODULE_ID, 'archivist') ||
        {};
      const dType = String(dFlags.sheetType || '').toLowerCase();
      if (dType === 'character' || dType === 'pc' || dType === 'npc' || dType === 'creature')
        return 'characters';
      if (dType === 'item') return 'items';
      if (dType === 'faction') return 'factions';
      if (dType === 'location') return 'locationsAssociative';
      return 'entries';
    }
    return null;
  }

  _docForLink(doc) {
    if (doc?.documentName === 'JournalEntryPage') return doc;
    if (doc?.documentName === 'JournalEntry') {
      const pages = doc.pages?.contents || [];
      return pages.find((p) => p.type === 'text') || doc;
    }
    return this.document;
  }

  _getArchivistFlags() {
    return this.document?.getFlag?.(CONFIG.MODULE_ID, 'archivist') || {};
  }

  _getInfoHtml(page) {
    try {
      if (page?.type === 'text') {
        const fmt = Number(page?.text?.format ?? 0);
        const md = page?.text?.markdown;
        const content = page?.text?.content;
        console.log(`[Sheet] _getInfoHtml (page):`, {
          journalName: this.document?.name,
          format: fmt,
          markdownLength: md?.length || 0,
          contentLength: content?.length || 0,
          markdownPreview: (md || '').substring(0, 100),
        });
        if (fmt === 2 && typeof md === 'string') {
          // If markdown contains raw HTML (legacy/mis-synced), prefer it directly
          const mdTrim = (md || '').trim();
          const mdLooksHtml = mdTrim.startsWith('<') && mdTrim.includes('>');
          if (mdLooksHtml) return mdTrim;
          // Convert Markdown to HTML for display
          const html = Utils.markdownToStoredHtml(md);
          console.log(
            `[Sheet] Converted markdown to HTML, length:`,
            html.length
          );
          return html;
        }
        // fmt === 1 or unknown: treat content as HTML if present
        return String(content || md || '');
      }
      const entry = this.document;
      const pages = entry?.pages?.contents || [];
      const p = pages.find((x) => x.type === 'text');
      if (p) {
        const fmt = Number(p?.text?.format ?? 0);
        const md = p?.text?.markdown;
        const content = p?.text?.content;
        console.log(`[Sheet] _getInfoHtml (fallback):`, {
          journalName: entry?.name,
          format: fmt,
          markdownLength: md?.length || 0,
          contentLength: content?.length || 0,
          markdownPreview: (md || '').substring(0, 100),
        });
        if (fmt === 2 && typeof md === 'string') {
          const mdTrim = (md || '').trim();
          const mdLooksHtml = mdTrim.startsWith('<') && mdTrim.includes('>');
          if (mdLooksHtml) return mdTrim;
          const html = Utils.markdownToStoredHtml(md);
          console.log(
            `[Sheet] Converted markdown to HTML, length:`,
            html.length
          );
          return html;
        }
        return String(content || md || '');
      }
    } catch (e) {
      console.error('[Sheet] _getInfoHtml error:', e);
    }
    return '';
  }

  /**
   * Resolve the best-available image for a custom sheet document (JournalEntry or Page),
   * following the same fallback chain as the header avatar.
   */
  _resolveSheetImage(doc) {
    try {
      const entry =
        doc?.documentName === 'JournalEntryPage'
          ? doc.parent
          : doc?.documentName === 'JournalEntry'
            ? doc
            : null;
      if (!entry) return '';
      let image = String(entry?.img || '').trim();
      const f = entry?.getFlag?.(CONFIG.MODULE_ID, 'archivist') || {};
      const st = String(f.sheetType || '').toLowerCase();
      if (!image) {
        const flagImg = String(f.image || '').trim();
        if (flagImg) image = flagImg;
      }
      if (!image) {
        if (st === 'pc' || st === 'npc' || st === 'creature' || st === 'character') {
          const actorId = (f.foundryRefs?.actors || [])[0];
          const actor = actorId ? game.actors?.get?.(actorId) : null;
          if (actor?.img) image = String(actor.img).trim();
        } else if (st === 'item') {
          const itemId = (f.foundryRefs?.items || [])[0];
          const itm = itemId ? game.items?.get?.(itemId) : null;
          if (itm?.img) image = String(itm.img).trim();
        } else if (st === 'location') {
          const sceneId = (f.foundryRefs?.scenes || [])[0];
          const scene = sceneId ? game.scenes?.get?.(sceneId) : null;
          const sc = scene?.thumbnail || scene?.img || '';
          if (sc) image = String(sc).trim();
        }
      }
      // Hub fallback removed
      if (!image) {
        if (st === 'creature') return 'modules/archivist-sync/assets/icons/creature.svg';
        if (st === 'pc' || st === 'npc' || st === 'character')
          return 'icons/svg/mystery-man.svg';
        if (st === 'item') return 'icons/svg/item-bag.svg';
        if (st === 'location') return 'icons/svg/mountain.svg';
        if (st === 'faction') return 'icons/svg/village.svg';
      }
      return image;
    } catch (_) {
      return '';
    }
  }

  async _renderLinkedGrids() {
    try {
      const root = this.element;
      // Render sequencing guard to prevent interleaved duplicate appends
      const __seq = (this._lgSeq = (this._lgSeq || 0) + 1);
      const isCurrent = () => this._lgSeq === __seq;
      const uniq = (arr) => Array.from(new Set((arr || []).map(String)));
      const flags = this._getArchivistFlags();
      const refs = flags.archivistRefs || {};
      const byId = (id) => this._findPageOrEntryByArchivistId(id);
      const byActorId = (id) =>
        (game.actors?.contents || []).find(
          (a) => a.getFlag(CONFIG.MODULE_ID, 'archivistId') === id
        );
      const byItemId = (id) =>
        (game.items?.contents || []).find(
          (i) => i.getFlag(CONFIG.MODULE_ID, 'archivistId') === id
        );

      const hideByOwnership = settingsManager.getHideByOwnership?.();
      const canSee = (doc) =>
        !hideByOwnership ||
        game.user?.isGM ||
        doc?.testUserPermission?.(game.user, 'OBSERVED');

      const setCount = (tab, count) => {
        try {
          const a =
            root.parentElement?.querySelector?.(
              `.archivist-nav [data-tab="${tab}"]`
            ) || root.querySelector?.(`.archivist-nav [data-tab="${tab}"]`);
          if (!a) return;
          // Write only the label so an icon inside the tab link survives.
          const label = a.querySelector?.('.archivist-tab-label') || a;
          const base =
            a.dataset._label || String(label.textContent || '').trim() || tab;
          if (!a.dataset._label) a.dataset._label = base;
          label.textContent = count > 0 ? `${base} (${count})` : base;
        } catch (_) {}
      };

      // Characters panel (outbound only)
      const charactersEl = root.querySelector(
        '.tab[data-tab="characters"] .archivist-grid'
      );
      if (charactersEl) {
        charactersEl.innerHTML = '';
        let ids = [];
        try {
          const { linkIndexer } = await import(
            '../../modules/links/indexer.js'
          );
          if (!isCurrent()) return;
          if (!linkIndexer._built) linkIndexer.buildFromWorld();
          const myId =
            this._getArchivistFlags().archivistId || this.document.id;
          const out = linkIndexer.outboundByFromId.get(myId) || {};
          ids = Array.isArray(out.characters) ? out.characters.slice() : [];
          ids.sort();
        } catch (_) {
          ids = [];
        }
        if (!isCurrent()) return;
        for (const id of ids) {
          const actor = byActorId(id);
          const targetDoc = actor || byId(id);
          if (targetDoc && !canSee(targetDoc)) continue;
          const name = actor?.name || targetDoc?.name || `Character ${id}`;
          const img =
            this._resolveSheetImage(targetDoc) ||
            actor?.img ||
            'icons/svg/mystery-man.svg';
          const el = document.createElement('div');
          el.className = 'archivist-card';
          el.dataset.archivistId = id;
          el.innerHTML = `<img src="${img}" alt=""/><span class="name">${foundry.utils.escapeHTML(name)}</span><div class="actions"><button type="button" data-action="unlink" data-bucket="characters" data-archivist-id="${id}" title="Unlink"><i class="fas fa-unlink"></i></button></div>`;
          charactersEl.appendChild(el);
        }
        setCount('characters', charactersEl.children.length);
      }

      // PCs/NPCs split (outbound only)
      const pcsEl = root.querySelector(
        '.tab[data-tab="pcs"] .archivist-grid, .tab[data-tab="pcs"] .pcs-grid'
      );
      const npcsEl = root.querySelector(
        '.tab[data-tab="npcs"] .archivist-grid, .tab[data-tab="npcs"] .npcs-grid'
      );
      const creaturesEl = root.querySelector('.tab[data-tab="creatures"] .archivist-grid');
      if (pcsEl || npcsEl || creaturesEl) {
        let allCharIds = [];
        try {
          const { linkIndexer } = await import(
            '../../modules/links/indexer.js'
          );
          if (!isCurrent()) return;
          if (!linkIndexer._built) linkIndexer.buildFromWorld();
          const myId =
            this._getArchivistFlags().archivistId || this.document.id;
          const out = linkIndexer.outboundByFromId.get(myId) || {};
          allCharIds = Array.isArray(out.characters)
            ? out.characters.slice()
            : [];
        } catch (_) {
          allCharIds = [];
        }
        if (!isCurrent()) return;
        allCharIds.sort();
        const classify = (id) => {
          const target = byId(id);
          const sheetType = String(
            (target?.getFlag?.(CONFIG.MODULE_ID, 'archivist') || {})
              .sheetType || ''
          ).toLowerCase();
          if (sheetType === 'pc' || sheetType === 'character') return 'pc';
          if (sheetType === 'npc') return 'npc';
          if (sheetType === 'creature') return 'creature';
          const actor = byActorId(id);
          const t = String(actor?.type || '').toLowerCase();
          if (t === 'character') return 'pc';
          if (t === 'npc' || t === 'monster') return 'npc';
          return 'pc';
        };
        if (pcsEl) pcsEl.innerHTML = '';
        if (npcsEl) npcsEl.innerHTML = '';
        if (creaturesEl) creaturesEl.innerHTML = '';
        for (const id of allCharIds) {
          const bucket = classify(id);
          const container = bucket === 'creature' ? creaturesEl : bucket === 'npc' ? npcsEl : pcsEl;
          if (!container) continue;
          const actor = byActorId(id);
          const targetDoc = actor || byId(id);
          if (targetDoc && !canSee(targetDoc)) continue;
          const name = actor?.name || targetDoc?.name || `Character ${id}`;
          const img =
            this._resolveSheetImage(targetDoc) ||
            actor?.img ||
            'icons/svg/mystery-man.svg';
          const el = document.createElement('div');
          el.className = 'archivist-card';
          el.dataset.archivistId = id;
          el.innerHTML = `<img src="${img}" alt=""/><span class="name">${foundry.utils.escapeHTML(name)}</span><div class="actions"><button type="button" data-action="unlink" data-bucket="characters" data-archivist-id="${id}" title="Unlink"><i class="fas fa-unlink"></i></button></div>`;
          container.appendChild(el);
        }
        if (pcsEl) setCount('pcs', pcsEl.children.length);
        if (npcsEl) setCount('npcs', npcsEl.children.length);
        if (creaturesEl) setCount('creatures', creaturesEl.children.length);
      }

      // Factions (outbound only)
      const factionsEl = root.querySelector(
        '.tab[data-tab="factions"] .archivist-grid, .factions-grid'
      );
      if (factionsEl) {
        factionsEl.innerHTML = '';
        let ids = [];
        try {
          const { linkIndexer } = await import(
            '../../modules/links/indexer.js'
          );
          if (!isCurrent()) return;
          if (!linkIndexer._built) linkIndexer.buildFromWorld();
          const myId =
            this._getArchivistFlags().archivistId || this.document.id;
          const out = linkIndexer.outboundByFromId.get(myId) || {};
          ids = Array.isArray(out.factions) ? out.factions.slice() : [];
        } catch (_) {
          ids = [];
        }
        if (!isCurrent()) return;
        ids.sort();
        for (const id of ids) {
          const j = byId(id);
          if (j && !canSee(j)) continue;
          const name = j?.name || `Faction ${id}`;
          const img = this._resolveSheetImage(j) || 'icons/svg/village.svg';
          const el = document.createElement('div');
          el.className = 'archivist-card';
          el.dataset.archivistId = id;
          el.innerHTML = `<img src="${img}" alt=""/><span class="name">${foundry.utils.escapeHTML(name)}</span><div class="actions"><button type="button" data-action="unlink" data-bucket="factions" data-archivist-id="${id}" title="Unlink"><i class="fas fa-unlink"></i></button></div>`;
          factionsEl.appendChild(el);
        }
        setCount('factions', factionsEl.children.length);
      }

      // Items grid (outbound only)
      const itemsEl = root.querySelector(
        '.tab[data-tab="items"] .archivist-grid, .items-grid'
      );
      if (itemsEl) {
        itemsEl.innerHTML = '';
        let ids = [];
        try {
          const { linkIndexer } = await import(
            '../../modules/links/indexer.js'
          );
          if (!isCurrent()) return;
          if (!linkIndexer._built) linkIndexer.buildFromWorld();
          const myId =
            this._getArchivistFlags().archivistId || this.document.id;
          const out = linkIndexer.outboundByFromId.get(myId) || {};
          ids = Array.isArray(out.items) ? out.items.slice() : [];
        } catch (_) {
          ids = [];
        }
        if (!isCurrent()) return;
        ids.sort();
        for (const id of ids) {
          const itm = byItemId(id);
          if (itm && !canSee(itm)) continue;
          const name = itm?.name || `Item ${id}`;
          const targetDoc = byId(id);
          const img =
            this._resolveSheetImage(targetDoc) ||
            itm?.img ||
            'icons/svg/item-bag.svg';
          const card = document.createElement('div');
          card.className = 'archivist-card';
          card.dataset.archivistId = id;
          card.innerHTML = `<img src="${img}" alt=""/><span class="name">${foundry.utils.escapeHTML(name)}</span><div class="actions"><button type="button" data-action="unlink" data-bucket="items" data-archivist-id="${id}" title="Unlink"><i class="fas fa-unlink"></i></button></div>`;
          itemsEl.appendChild(card);
        }
        setCount('items', itemsEl.children.length);
      }

      // Journals grid
      const journalsGrid = root.querySelector(
        '.tab[data-tab="journals"] .archivist-journals'
      );
      if (journalsGrid) {
        journalsGrid.innerHTML = '';
        const f = this._getArchivistFlags();
        let jRefs = Array.isArray(f?.foundryRefs?.journals)
          ? f.foundryRefs.journals.slice()
          : [];
        jRefs = uniq(jRefs);
        jRefs.sort();
        const frag = document.createDocumentFragment();
        for (const ref of jRefs) {
          // ref can be a JournalEntry id or a JournalEntryPage UUID
          let j = null;
          let page = null;
          if (typeof ref === 'string' && ref.includes('JournalEntryPage.')) {
            try {
              page = await fromUuid(ref);
            } catch (_) {
              page = null;
            }
            j = page?.parent || null;
          } else {
            j =
              (game.journal?.contents || []).find((x) => x.id === ref) || null;
          }
          if (j && !canSee(j)) continue;
          const name = page?.name || j?.name || 'Journal';
          const img = j?.img || 'icons/svg/book.svg';
          const card = document.createElement('div');
          card.className = 'archivist-card';
          card.dataset.journalRef = String(ref);
          card.innerHTML = `<img src="${img}" alt=""/><span class="name">${foundry.utils.escapeHTML(name)}</span><div class="actions"><button type="button" data-action="unlink-foundry-journal" data-journal-ref="${foundry.utils.escapeHTML(String(ref))}" title="Unlink"><i class="fas fa-unlink"></i></button></div>`;
          // Add click handler to open journal
          if (j) {
            card.addEventListener('click', (ev) => {
              if (ev.target?.closest?.('.actions')) return;
              ev.preventDefault();
              // If a page ref is present, render and focus that page
              const open = async () => {
                await j.sheet?.render?.({ force: true });
                try {
                  if (page && j.sheet?.pages) {
                    const found = j.sheet.pages.get?.(page.id) || null;
                    // Best-effort: some systems/pages expose an activate/scroll method
                    if (found?.activate) found.activate();
                  }
                } catch (_) {}
                j.sheet?.bringToFront?.();
              };
              open();
            });
          }
          frag.appendChild(card);
        }
        if (!isCurrent()) return;
        journalsGrid.innerHTML = '';
        journalsGrid.appendChild(frag);
        setCount('journals', journalsGrid.children.length);
      }

      // Locations associative grid (outbound only)
      const assocGrid = root.querySelector(
        '.tab[data-tab="locations"] .archivist-grid, .locations-grid'
      );
      if (assocGrid) {
        let ids = [];
        try {
          const { linkIndexer } = await import(
            '../../modules/links/indexer.js'
          );
          if (!linkIndexer._built) linkIndexer.buildFromWorld();
          const myId =
            this._getArchivistFlags().archivistId || this.document.id;
          const out = linkIndexer.outboundByFromId.get(myId) || {};
          ids = Array.isArray(out.locationsAssociative)
            ? out.locationsAssociative.slice()
            : [];
        } catch (_) {
          ids = [];
        }
        ids = uniq(ids);
        ids.sort();
        const frag = document.createDocumentFragment();
        for (const id of ids) {
          const j = byId(id);
          if (j && !canSee(j)) continue;
          const name = j?.name || j?.parent?.name || `Location ${id}`;
          const img = this._resolveSheetImage(j) || 'icons/svg/mountain.svg';
          const el = document.createElement('div');
          el.className = 'archivist-card';
          el.dataset.archivistId = id;
          el.innerHTML = `<img src="${img}" alt=""/><span class="name">${foundry.utils.escapeHTML(name)}</span><div class="actions"><button type="button" data-action="unlink" data-bucket="locationsAssociative" data-archivist-id="${id}" title="Unlink"><i class="fas fa-unlink"></i></button></div>`;
          frag.appendChild(el);
        }
        if (!isCurrent()) return;
        assocGrid.innerHTML = '';
        assocGrid.appendChild(frag);
        setCount('locations', assocGrid.children.length);
      }
    } catch (e) {
      console.warn(
        '[Archivist Sync][PageV2] _renderLinkedGrids (Base) failed',
        e
      );
    }
  }

  async _renderActorItemCards() {
    try {
      const root = this.element;
      const flags = this._getArchivistFlags();
      // Linked Actor card (Character sheet)
      const actorWrap = root.querySelector('.linked-actor-card');
      if (actorWrap) {
        actorWrap.innerHTML = '';
        const actorId = (flags.foundryRefs?.actors || [])[0] || null;
        if (actorId) {
          const actor = game.actors?.get?.(actorId) || null;
          if (actor) {
            const img = actor.img || 'icons/svg/mystery-man.svg';
            const card = document.createElement('div');
            card.className = 'mini-card';
            card.innerHTML = `<img src="${img}" alt=""/><span class="name">${foundry.utils.escapeHTML(actor.name)}</span><span class="actions"><button type="button" data-action="open-linked-actor" title="Open"><i class="fas fa-external-link-alt"></i></button><button type="button" data-action="unlink-linked-actor" title="Unlink"><i class="fas fa-unlink"></i></button></span>`;
            actorWrap.appendChild(card);
            const openBtn = card.querySelector(
              '[data-action="open-linked-actor"]'
            );
            const unlinkBtn = card.querySelector(
              '[data-action="unlink-linked-actor"]'
            );
            if (openBtn)
              openBtn.addEventListener('click', (ev) => {
                ev.preventDefault();
                actor.sheet?.render?.(true);
              });
            if (unlinkBtn)
              unlinkBtn.addEventListener('click', async (ev) => {
                ev.preventDefault();
                const next = { ...(flags.foundryRefs || {}) };
                next.actors = [];
                await this.document.setFlag(CONFIG.MODULE_ID, 'archivist', {
                  ...flags,
                  foundryRefs: next,
                });
                await Utils.clearActorArchivistLink(actor, flags.archivistId);
                this.render(false);
              });
          }
        }
      }

      // Linked Item card (Item sheet)
      const itemWrap = root.querySelector('.linked-item-card');
      if (itemWrap) {
        itemWrap.innerHTML = '';
        const itemId = (flags.foundryRefs?.items || [])[0] || null;
        if (itemId) {
          const itm = game.items?.get?.(itemId) || null;
          if (itm) {
            const img = itm.img || 'icons/svg/item-bag.svg';
            const card = document.createElement('div');
            card.className = 'mini-card';
            card.innerHTML = `<img src="${img}" alt=""/><span class="name">${foundry.utils.escapeHTML(itm.name)}</span><span class="actions"><button type="button" data-action="open-linked-item" title="Open"><i class="fas fa-external-link-alt"></i></button><button type="button" data-action="unlink-linked-item" title="Unlink"><i class="fas fa-unlink"></i></button></span>`;
            itemWrap.appendChild(card);
            const openBtn = card.querySelector(
              '[data-action="open-linked-item"]'
            );
            const unlinkBtn = card.querySelector(
              '[data-action="unlink-linked-item"]'
            );
            if (openBtn)
              openBtn.addEventListener('click', (ev) => {
                ev.preventDefault();
                itm.sheet?.render?.(true);
              });
            if (unlinkBtn)
              unlinkBtn.addEventListener('click', async (ev) => {
                ev.preventDefault();
                const next = { ...(flags.foundryRefs || {}) };
                next.items = [];
                await this.document.setFlag(CONFIG.MODULE_ID, 'archivist', {
                  ...flags,
                  foundryRefs: next,
                });
                this.render(false);
              });
          }
        }
      }
    } catch (e) {
      console.warn('[Archivist Sync][V2] _renderActorItemCards failed', e);
    }
  }

  _findPageOrEntryByArchivistId(id) {
    const journals = game.journal?.contents || [];
    for (const j of journals) {
      const pages = j.pages?.contents || [];
      for (const p of pages) {
        const pid = p.getFlag(CONFIG.MODULE_ID, 'archivistId');
        if (pid && pid === id) return p;
      }
    }
    return (
      journals.find(
        (j) =>
          (j.getFlag(CONFIG.MODULE_ID, 'archivist') || {}).archivistId === id
      ) || null
    );
  }

  static SHEET_TYPE_TO_IMAGE_ENTITY_TYPE = {
    pc: 'character',
    npc: 'character',
    creature: 'character',
    character: 'character',
    item: 'item',
    location: 'location',
    faction: 'faction',
  };

  /**
   * Resolve a genuinely local Foundry image path worth uploading to Archivist,
   * mirroring _resolveSheetImage's fallback chain but stopping before the
   * default-icon fallback (nothing useful to upload in that case).
   */
  _resolveLocalImageForUpload() {
    const entry = this.document;
    if (!entry) return null;
    const f = entry?.getFlag?.(CONFIG.MODULE_ID, 'archivist') || {};
    const st = String(f.sheetType || '').toLowerCase();
    const explicit = String(entry?.img || '').trim();
    if (explicit) return explicit;
    if (st === 'pc' || st === 'npc' || st === 'creature' || st === 'character') {
      const actorId = (f.foundryRefs?.actors || [])[0];
      const actor = actorId ? game.actors?.get?.(actorId) : null;
      if (actor?.img) return String(actor.img).trim();
    } else if (st === 'item') {
      const itemId = (f.foundryRefs?.items || [])[0];
      const itm = itemId ? game.items?.get?.(itemId) : null;
      if (itm?.img) return String(itm.img).trim();
    } else if (st === 'location') {
      const sceneId = (f.foundryRefs?.scenes || [])[0];
      const scene = sceneId ? game.scenes?.get?.(sceneId) : null;
      const sc = scene?.thumbnail || scene?.img || '';
      if (sc) return String(sc).trim();
    }
    return null;
  }

  /**
   * Upload the sheet's local Foundry image (Actor/Item/Scene/journal img) to
   * Archivist via the presigned-URL flow, so it's visible outside Foundry.
   * Not available for Quests — the API has no image support for that type.
   */
  async _onUploadLocalImage() {
    const flags = this._getArchivistFlags();
    const sheetType = String(flags.sheetType || '').toLowerCase();
    const entityType =
      ArchivistBasePageSheetV2.SHEET_TYPE_TO_IMAGE_ENTITY_TYPE[sheetType];
    if (!entityType) return;
    const archivistId = String(flags.archivistId || '');
    const apiKey = settingsManager.getApiKey?.();
    const campaignId = settingsManager.getSelectedWorldId?.();
    if (!apiKey || !campaignId || !archivistId) {
      ui.notifications?.warn?.('Archivist world not configured.');
      return;
    }
    const src = this._resolveLocalImageForUpload();
    if (!src) {
      ui.notifications?.warn?.('No local image found to upload for this sheet.');
      return;
    }
    if (/^https?:\/\//i.test(src)) {
      ui.notifications?.info?.(
        'This image is already hosted remotely; nothing to upload.'
      );
      return;
    }
    ui.notifications?.info?.('Uploading image to Archivist…');
    try {
      const res = await fetch(src);
      if (!res.ok) throw new Error(`Could not read local image (HTTP ${res.status})`);
      const blob = await res.blob();
      const contentType = blob.type || 'image/png';
      const fileName = src.split('/').pop() || 'image';
      const result = await archivistApi.uploadEntityImage(apiKey, campaignId, {
        entityType,
        entityId: archivistId,
        fileName,
        contentType,
        bytes: blob,
      });
      if (result.success) {
        ui.notifications?.info?.('Image uploaded to Archivist.');
      } else {
        ui.notifications?.error?.(
          `Image upload failed: ${result.message || 'unknown error'}`
        );
      }
    } catch (e) {
      console.warn('[Archivist Sync][V2] Local image upload failed', e);
      ui.notifications?.error?.('Image upload failed. See console for details.');
    }
  }
}

export class EntryPageSheetV2 extends ArchivistBasePageSheetV2 {
  static PARTS = {
    form: { template: 'modules/archivist-sync/templates/sheets/entry.hbs' },
  };
}
export class PCPageSheetV2 extends ArchivistBasePageSheetV2 {
  static PARTS = {
    form: { template: 'modules/archivist-sync/templates/sheets/character.hbs' },
  };
}
export class NPCPageSheetV2 extends ArchivistBasePageSheetV2 {
  static PARTS = {
    form: { template: 'modules/archivist-sync/templates/sheets/character.hbs' },
  };
}
export class CreaturePageSheetV2 extends ArchivistBasePageSheetV2 {
  static PARTS = {
    form: { template: 'modules/archivist-sync/templates/sheets/creature.hbs' },
  };
}
export class CharacterPageSheetV2 extends PCPageSheetV2 {}
export class ItemPageSheetV2 extends ArchivistBasePageSheetV2 {
  static PARTS = {
    form: { template: 'modules/archivist-sync/templates/sheets/item.hbs' },
  };
}

export class LocationPageSheetV2 extends ArchivistBasePageSheetV2 {
  static PARTS = {
    form: { template: 'modules/archivist-sync/templates/sheets/location.hbs' },
  };

  async _onRender(context, options) {
    await super._onRender(context, options);
    try {
      const root = this.element;
      // Tab toggling
      try {
        const nav = root.querySelector('.archivist-nav');
        const tabs = root.querySelectorAll('.archivist-content .tab');
        const setActive = (id) => {
          root
            .querySelectorAll('.archivist-nav .item')
            .forEach((a) => a.classList.toggle('active', a.dataset.tab === id));
          tabs.forEach((s) =>
            s.classList.toggle('active', s.dataset.tab === id)
          );
        };
        const current =
          root.querySelector('.archivist-nav .item.active')?.dataset.tab ||
          'info';
        setActive(current);
        nav?.addEventListener('click', (ev) => {
          const a = ev.target?.closest?.('.item[data-tab]');
          if (!a) return;
          ev.preventDefault();
          setActive(a.dataset.tab);
        });
      } catch (_) {}

      // Scene drop target
      const sceneTarget = root.querySelector('[data-drop="scene"]');
      if (sceneTarget) {
        sceneTarget.addEventListener('dragover', (ev) => ev.preventDefault());
        sceneTarget.addEventListener('drop', async (ev) => {
          ev.preventDefault();
          try {
            const dataStr = ev.dataTransfer?.getData('text/plain') || '';
            const data = dataStr ? JSON.parse(dataStr) : null;
            const uuid = data?.uuid || data?.data?.uuid || data?.text;
            const doc = uuid ? await fromUuid(uuid) : null;
            if (doc?.documentName !== 'Scene') return;
            const flags = this._getArchivistFlags();
            flags.foundryRefs = flags.foundryRefs || {
              actors: [],
              items: [],
              scenes: [],
              journals: [],
            };
            flags.foundryRefs.scenes = [doc.id];
            await this.document.setFlag(CONFIG.MODULE_ID, 'archivist', flags);
            ui.notifications?.info?.('Linked scene to location');
          } catch (e) {
            console.warn('[Archivist Sync][V2] Scene drop failed', e);
          }
        });
      }

      // Parent drop target
      const parentTarget = root.querySelector('[data-drop="parent-location"]');
      if (parentTarget) {
        if (!game.user?.isGM) {
          parentTarget.style.pointerEvents = 'none';
        } else {
          parentTarget.addEventListener('dragover', (ev) =>
            ev.preventDefault()
          );
          parentTarget.addEventListener('drop', async (ev) => {
            ev.preventDefault();
            try {
              const dataStr = ev.dataTransfer?.getData('text/plain') || '';
              const data = dataStr ? JSON.parse(dataStr) : null;
              const uuid = data?.uuid || data?.data?.uuid || data?.text;
              const doc = uuid ? await fromUuid(uuid) : null;
              const entry =
                doc?.documentName === 'JournalEntryPage' ? doc.parent : doc;
              if (entry?.documentName !== 'JournalEntry') return;
              const f = entry.getFlag(CONFIG.MODULE_ID, 'archivist') || {};
              if (f.sheetType !== 'location') return;
              const parentKey = f.archivistId || entry.id;
              const success = await setLocationParent(this.document, parentKey);
              if (success) this.render(false);
            } catch (e) {
              console.warn('[Archivist Sync][V2] Parent drop failed', e);
            }
          });
        }
      }

      // Render tree and cards
      this._renderLocationTree();
      this._renderLocationCards();
      // Do not call _renderLinkedGrids() here; base _onRender already invoked it
    } catch (e) {
      console.warn('[Archivist Sync][V2] Location _onRender failed', e);
    }
  }

  async _renderLocationTree() {
    try {
      const root = this.element;
      const flags = this._getArchivistFlags();
      const myId = flags.archivistId || null;
      const ancEl = root.querySelector('.archivist-location-ancestors');
      const descWrap = root.querySelector('.archivist-location-descendants');
      if (!myId || (!ancEl && !descWrap)) return;
      const { linkIndexer } = await import('../../modules/links/indexer.js');
      if (!linkIndexer._built) linkIndexer.buildFromWorld();
      if (ancEl) {
        ancEl.innerHTML = '';
        const chain = linkIndexer.ancestorsByLocationId.get(myId) || [];
        const full = [...chain, myId];
        for (let i = 0; i < full.length; i++) {
          const id = full[i];
          const j = (game.journal?.contents || []).find(
            (x) =>
              (x.getFlag(CONFIG.MODULE_ID, 'archivist') || {}).archivistId ===
              id
          );
          const a = document.createElement('a');
          a.href = '#';
          a.textContent = j?.name || 'Location';
          a.addEventListener('click', (ev) => {
            ev.stopPropagation();
            ev.stopImmediatePropagation?.();
            ev.preventDefault();
            if (j)
              j.sheet
                ?.render?.({ force: true })
                .then((app) => app?.bringToFront?.());
          });
          ancEl.appendChild(a);
          if (i < full.length - 1) ancEl.append(' › ');
        }
      }
      if (descWrap) {
        descWrap.innerHTML = '';
        const ul = document.createElement('ul');
        const renderChildren = (parentId, ulNode) => {
          const kids = (linkIndexer.childrenByLocationId.get(parentId) || [])
            .slice()
            .sort();
          for (const id of kids) {
            const j = (game.journal?.contents || []).find(
              (x) =>
                (x.getFlag(CONFIG.MODULE_ID, 'archivist') || {}).archivistId ===
                id
            );
            const li = document.createElement('li');
            const a = document.createElement('a');
            a.href = '#';
            a.textContent = j?.name || 'Location';
            a.addEventListener('click', (ev) => {
              ev.stopPropagation();
              ev.stopImmediatePropagation?.();
              ev.preventDefault();
              if (j)
                j.sheet
                  ?.render?.({ force: true })
                  .then((app) => app?.bringToFront?.());
            });
            li.appendChild(a);
            const inner = document.createElement('ul');
            renderChildren(id, inner);
            if (inner.children.length) li.appendChild(inner);
            ulNode.appendChild(li);
          }
        };
        renderChildren(myId, ul);
        descWrap.appendChild(ul);
      }
    } catch (e) {
      console.warn('[Archivist Sync][V2] renderLocationTree failed', e);
    }
  }

  async _renderLocationCards() {
    try {
      const root = this.element;
      const flags = this._getArchivistFlags();
      // Parent card
      const parentWrap = root.querySelector('.parent-location-card');
      if (parentWrap) {
        parentWrap.innerHTML = '';
        const parentKey = flags.parentLocationId || null;
        if (parentKey) {
          const journals = game.journal?.contents || [];
          const parentJ = journals.find((j) => {
            const f = j.getFlag(CONFIG.MODULE_ID, 'archivist') || {};
            return (
              (f.archivistId && f.archivistId === parentKey) ||
              j.id === parentKey
            );
          });
          if (parentJ) {
            const card = document.createElement('div');
            card.className = 'mini-card';
            const imgSrc =
              this._resolveSheetImage(parentJ) || 'icons/svg/mountain.svg';
            card.innerHTML = `<img src="${imgSrc}" alt=""/><span class="name">${foundry.utils.escapeHTML(parentJ.name)}</span><span class="actions"><button type="button" data-action="open-parent" title="Open"><i class="fas fa-external-link-alt"></i></button><button type="button" data-action="clear-parent" title="Unlink"><i class="fas fa-unlink"></i></button></span>`;
            parentWrap.appendChild(card);
            const openBtn = card.querySelector('[data-action="open-parent"]');
            const unlinkBtn = card.querySelector(
              '[data-action="clear-parent"]'
            );
            if (openBtn) {
              openBtn.addEventListener('click', (ev) => {
                ev.preventDefault();
                parentJ?.sheet
                  ?.render?.({ force: true })
                  .then((app) => app?.bringToFront?.());
              });
            }
            if (unlinkBtn) {
              unlinkBtn.addEventListener('click', async (ev) => {
                ev.preventDefault();
                const success = await setLocationParent(this.document, null);
                if (success) this.render(false);
              });
            }
          }
        }
      }

      // Scene card
      const sceneWrap = root.querySelector('.linked-scene-card');
      if (sceneWrap) {
        sceneWrap.innerHTML = '';
        const sceneId = (flags.foundryRefs?.scenes || [])[0] || null;
        if (sceneId) {
          const scene = game.scenes?.get?.(sceneId) || null;
          if (scene) {
            const thumb =
              scene.thumbnail || scene.img || 'icons/svg/village.svg';
            const card = document.createElement('div');
            card.className = 'mini-card';
            card.innerHTML = `<img src="${thumb}" alt=""/><span class="name">${foundry.utils.escapeHTML(scene.name)}</span><span class="actions"><button type="button" data-action="open-scene" title="Open"><i class="fas fa-external-link-alt"></i></button><button type="button" data-action="unlink-scene" title="Unlink"><i class="fas fa-unlink"></i></button></span>`;
            sceneWrap.appendChild(card);
            const openBtn = card.querySelector('[data-action="open-scene"]');
            const unlinkBtn = card.querySelector(
              '[data-action="unlink-scene"]'
            );
            if (openBtn)
              openBtn.addEventListener('click', (ev) => {
                ev.preventDefault();
                scene.view();
              });
            if (unlinkBtn)
              unlinkBtn.addEventListener('click', async (ev) => {
                ev.preventDefault();
                const next = { ...(flags.foundryRefs || {}) };
                next.scenes = [];
                await this.document.setFlag(CONFIG.MODULE_ID, 'archivist', {
                  ...flags,
                  foundryRefs: next,
                });
                this.render(false);
              });
          }
        }
      }
    } catch (e) {
      console.warn('[Archivist Sync][V2] _renderLocationCards failed', e);
    }
  }
}

export class FactionPageSheetV2 extends ArchivistBasePageSheetV2 {
  static PARTS = {
    form: { template: 'modules/archivist-sync/templates/sheets/faction.hbs' },
  };
}
export class RecapPageSheetV2 extends ArchivistBasePageSheetV2 {
  static PARTS = {
    form: { template: 'modules/archivist-sync/templates/sheets/recap.hbs' },
  };
}
export class JournalPageSheetV2 extends ArchivistBasePageSheetV2 {
  static PARTS = {
    form: { template: 'modules/archivist-sync/templates/sheets/journal.hbs' },
  };
}
export class QuestPageSheetV2 extends ArchivistBasePageSheetV2 {
  static PARTS = {
    form: { template: 'modules/archivist-sync/templates/sheets/quest.hbs' },
  };

  static TABS = {
    archivist: {
      navSelector: '.archivist-nav',
      contentSelector: '.archivist-content',
      initial: 'info',
    },
  };

  /**
   * Localize a key, returning null when i18n is unavailable or the key is
   * missing (Foundry returns the key unchanged on a miss) so callers can fall
   * back with `||`.
   * @param {string|null} key
   * @returns {string|null}
   * @private
   */
  static _localize(key) {
    if (!key) return null;
    try {
      const localized = game?.i18n?.localize?.(key);
      if (localized && localized !== key) return localized;
    } catch (_) {
      /* i18n not ready */
    }
    return null;
  }

  async _prepareContext(_options) {
    const ctx = await super._prepareContext(_options);
    const flags =
      this.document?.getFlag?.(CONFIG.MODULE_ID, 'archivist') || {};
    const qd = flags.questData || {};
    const questName = qd.questName || qd.quest_name || '';
    if (!ctx.setup.name || ctx.setup.name === 'Quest') {
      ctx.setup.name = questName || ctx.setup.name;
    }
    ctx.quest = {
      questGiver: qd.questGiver || qd.quest_giver || '',
      questCategory: qd.questCategory || qd.quest_category || 'n/a',
      status: qd.status || 'planned',
      successDefinition: qd.successDefinition || qd.success_definition || '',
      failureConditions: qd.failureConditions || qd.failure_conditions || '',
      nextAction: qd.nextAction || qd.next_action || '',
      resolution: qd.resolution || '',
      objectives: Array.isArray(qd.objectives) ? qd.objectives : [],
      progressLog: Array.isArray(qd.progressLog)
        ? qd.progressLog
        : Array.isArray(qd.progress_log)
          ? qd.progress_log
          : [],
      relatedCharacters: Array.isArray(qd.relatedCharacters)
        ? qd.relatedCharacters
        : Array.isArray(qd.related_characters)
          ? qd.related_characters
        : [],
      relatedFactions: Array.isArray(qd.relatedFactions)
        ? qd.relatedFactions
        : Array.isArray(qd.related_factions)
          ? qd.related_factions
        : [],
      relatedLocations: Array.isArray(qd.relatedLocations)
        ? qd.relatedLocations
        : Array.isArray(qd.related_locations)
          ? qd.related_locations
        : [],
      relatedItems: Array.isArray(qd.relatedItems)
        ? qd.relatedItems
        : Array.isArray(qd.related_items)
          ? qd.related_items
          : [],
      relatedEntityRefs: Array.isArray(qd.relatedEntityRefs)
        ? qd.relatedEntityRefs
        : Array.isArray(qd.related_entity_refs)
          ? qd.related_entity_refs
          : [],
      firstSession: qd.firstSession || qd.first_session || null,
      lastSession: qd.lastSession || qd.last_session || null,
    };
    // Status/category labels come from lang/en.json when available, falling
    // back to English defaults if i18n isn't ready or a key is missing. Status
    // values use hyphens (e.g. 'in-progress') while lang keys are camelCase.
    const statusKeyMap = {
      planned: 'planned',
      'in-progress': 'inProgress',
      blocked: 'blocked',
      failed: 'failed',
      done: 'done',
    };
    const statusFallback = {
      planned: 'Planned',
      'in-progress': 'In Progress',
      blocked: 'Blocked',
      failed: 'Failed',
      done: 'Done',
      'n/a': 'N/A',
    };
    const categoryFallback = {
      main: 'Main',
      side: 'Side',
      faction: 'Faction',
      personal: 'Personal',
      'n/a': '',
    };
    ctx.quest.statusLabel =
      QuestPageSheetV2._localize(
        statusKeyMap[ctx.quest.status]
          ? `ARCHIVIST_SYNC.quest.status.${statusKeyMap[ctx.quest.status]}`
          : null
      ) ||
      statusFallback[ctx.quest.status] ||
      ctx.quest.status;
    ctx.quest.statusIcon = {
      planned: 'fa-compass',
      'in-progress': 'fa-hourglass-half',
      blocked: 'fa-ban',
      failed: 'fa-skull-crossbones',
      done: 'fa-check-circle',
      'n/a': 'fa-question',
    }[ctx.quest.status] || 'fa-question';
    ctx.quest.categoryLabel =
      QuestPageSheetV2._localize(
        ctx.quest.questCategory && ctx.quest.questCategory !== 'n/a'
          ? `ARCHIVIST_SYNC.quest.category.${ctx.quest.questCategory}`
          : null
      ) ||
      categoryFallback[ctx.quest.questCategory] ||
      '';
    return ctx;
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    try {
      const root = this.element;
      if (!context.setup?.editingInfo) {
        this._renderQuestObjectives(root, context);
      }
      this._renderQuestProgress(root, context);
      this._renderQuestLinks(root, context);
      this._wireQuestEditActions(root, context);
    } catch (e) {
      console.warn('[Archivist Sync][V2] Quest _onRender failed', e);
    }
  }

  _renderQuestObjectives(root, context) {
    const list = root.querySelector('.quest-objectives-list');
    if (!list) return;
    const objectives = context.quest?.objectives || [];
    list.innerHTML = '';
    if (!objectives.length) {
      list.innerHTML = '<li class="quest-empty-state">No objectives</li>';
      return;
    }
    const iconMap = {
      pending: 'fa-circle',
      'in-progress': 'fa-hourglass-half',
      completed: 'fa-check-circle',
      failed: 'fa-times-circle',
      blocked: 'fa-ban',
    };
    for (const obj of objectives) {
      const li = document.createElement('li');
      li.className = `quest-objective quest-objective-${obj.status || 'pending'}`;
      const icon = iconMap[obj.status] || 'fa-circle';
      li.innerHTML = `<i class="fa-solid ${icon} quest-objective-icon"></i><span class="quest-objective-text">${foundry.utils.escapeHTML(obj.text || '')}</span>`;
      list.appendChild(li);
    }
  }

  _renderQuestProgress(root, context) {
    const list = root.querySelector('.quest-progress-log');
    if (!list) return;
    const entries = context.quest?.progressLog || [];
    list.innerHTML = '';
    if (!entries.length) {
      list.innerHTML =
        '<li class="quest-empty-state">No progress entries</li>';
      return;
    }
    for (const entry of entries) {
      const li = document.createElement('li');
      li.className = 'quest-progress-entry';
      const text = typeof entry === 'string' ? entry : entry.text || '';
      li.innerHTML = `<i class="fa-solid fa-caret-right quest-progress-icon"></i><span>${foundry.utils.escapeHTML(text)}</span>`;
      list.appendChild(li);
    }
  }

  /** Map an entityType (as stored in relatedEntityRefs) to its Links-tab grid selector. */
  static ENTITY_TYPE_TO_SELECTOR = {
    character: '.quest-related-characters',
    faction: '.quest-related-factions',
    location: '.quest-related-locations',
    item: '.quest-related-items',
  };

  /** Map a generic drop bucket (from _bucketForDrop) to the entityType Archivist expects. */
  static BUCKET_TO_ENTITY_TYPE = {
    characters: 'character',
    factions: 'faction',
    locationsAssociative: 'location',
    items: 'item',
  };

  _renderQuestLinks(root, context) {
    const q = context.quest || {};
    const refs = Array.isArray(q.relatedEntityRefs) ? q.relatedEntityRefs : [];
    const byType = { character: [], faction: [], location: [], item: [] };
    for (const ref of refs) {
      const t = String(ref?.entityType || '').toLowerCase();
      if (byType[t]) byType[t].push(ref);
    }
    // Legacy name-string fallbacks for quests that predate relatedEntityRefs
    const legacyByType = {
      character: q.relatedCharacters || [],
      faction: q.relatedFactions || [],
      location: q.relatedLocations || [],
      item: q.relatedItems || [],
    };

    for (const [type, sel] of Object.entries(
      QuestPageSheetV2.ENTITY_TYPE_TO_SELECTOR
    )) {
      const el = root.querySelector(sel);
      if (!el) continue;
      el.innerHTML = '';
      const refsForType = byType[type];
      if (!refsForType.length && !legacyByType[type]?.length) {
        el.innerHTML = '<span class="quest-empty-state">None</span>';
        continue;
      }
      for (const ref of refsForType) {
        const entityId = String(ref.entityId || '');
        const name = ref.label || ref.entityNameSnapshot || 'Unknown';
        const targetDoc = entityId
          ? this._findPageOrEntryByArchivistId(entityId)
          : null;
        const img = targetDoc
          ? this._resolveSheetImage(targetDoc)
          : 'icons/svg/mystery-man.svg';
        const card = document.createElement('div');
        card.className = 'archivist-card';
        card.dataset.archivistId = entityId;
        card.innerHTML = `<img src="${foundry.utils.escapeHTML(img)}" alt=""/><span class="name">${foundry.utils.escapeHTML(name)}</span>${game.user?.isGM ? `<div class="actions"><button type="button" data-action="unlink-quest-entity" data-entity-type="${type}" data-entity-id="${foundry.utils.escapeHTML(entityId)}" title="Unlink"><i class="fas fa-unlink"></i></button></div>` : ''}`;
        if (targetDoc) {
          card.addEventListener('click', (ev) => {
            if (ev.target?.closest?.('.actions')) return;
            const doc =
              targetDoc.documentName === 'JournalEntryPage'
                ? targetDoc.parent
                : targetDoc;
            doc?.sheet?.render?.(true);
          });
        }
        el.appendChild(card);
      }
      // Names without a resolvable entityId (legacy data) render as plain, unlinkable chips
      const linkedNames = new Set(
        refsForType.map((r) => r.label || r.entityNameSnapshot)
      );
      for (const name of legacyByType[type] || []) {
        if (linkedNames.has(name)) continue;
        const chip = document.createElement('span');
        chip.className = 'quest-link-chip';
        chip.textContent = name;
        el.appendChild(chip);
      }
    }
  }

  _wireQuestEditActions(root, context) {
    const addBtn = root.querySelector('[data-action="add-objective"]');
    if (addBtn) {
      addBtn.addEventListener('click', () => this._addObjective());
    }
    root.querySelectorAll('[data-action="remove-objective"]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        const idx = Number(
          ev.currentTarget.closest('[data-obj-index]')?.dataset.objIndex
        );
        if (Number.isFinite(idx)) this._removeObjective(idx);
      });
    });
    root
      .querySelectorAll('[data-action="unlink-quest-entity"]')
      .forEach((btn) => {
        btn.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (!game.user?.isGM) return;
          const { entityType, entityId } = ev.currentTarget.dataset;
          if (entityType && entityId)
            this._unlinkQuestEntity(entityType, entityId);
        });
      });

    // Seed select values (Handlebars has no per-option "selected" helper here)
    if (context.setup?.editingInfo) {
      const categorySelect = root.querySelector('.quest-category-select');
      if (categorySelect) categorySelect.value = context.quest?.questCategory || 'n/a';
      const statusSelect = root.querySelector('.quest-status-select');
      if (statusSelect) statusSelect.value = context.quest?.status || 'planned';

      root.querySelectorAll('[data-obj-index]').forEach((li) => {
        const idx = Number(li.dataset.objIndex);
        const obj = context.quest?.objectives?.[idx];
        if (!obj) return;
        const statusSel = li.querySelector('.quest-objective-status-select');
        if (statusSel) {
          statusSel.value = obj.status || 'pending';
          statusSel.addEventListener('change', () =>
            this._updateObjective(idx, { status: statusSel.value })
          );
        }
        const textInput = li.querySelector('.quest-objective-text-input');
        if (textInput) {
          textInput.addEventListener('change', () =>
            this._updateObjective(idx, { text: textInput.value })
          );
        }
      });
    }
  }

  /** Persist the current objectives array (local flags + remote PATCH). */
  async _syncObjectives(objectives) {
    ArchivistBasePageSheetV2._invalidateQuestsCache();
    const flags =
      this.document?.getFlag?.(CONFIG.MODULE_ID, 'archivist') || {};
    const qd = { ...(flags.questData || {}), objectives };
    await this.document.setFlag(CONFIG.MODULE_ID, 'archivist', {
      ...flags,
      questData: qd,
    });
    try {
      const apiKey = settingsManager.getApiKey?.();
      const archivistId = String(flags.archivistId || '');
      if (apiKey && archivistId) {
        await archivistApi.updateQuest(apiKey, archivistId, { objectives });
      }
    } catch (e) {
      console.warn('[Archivist Sync][V2] Failed to sync quest objectives', e);
    }
    this.render(false);
  }

  async _addObjective() {
    const flags =
      this.document?.getFlag?.(CONFIG.MODULE_ID, 'archivist') || {};
    const qd = flags.questData || {};
    const objectives = Array.isArray(qd.objectives)
      ? [...qd.objectives]
      : [];
    objectives.push({ text: 'New Objective', status: 'pending' });
    await this._syncObjectives(objectives);
  }

  async _removeObjective(idx) {
    const flags =
      this.document?.getFlag?.(CONFIG.MODULE_ID, 'archivist') || {};
    const qd = flags.questData || {};
    const objectives = Array.isArray(qd.objectives)
      ? [...qd.objectives]
      : [];
    objectives.splice(idx, 1);
    await this._syncObjectives(objectives);
  }

  async _updateObjective(idx, patch) {
    const flags =
      this.document?.getFlag?.(CONFIG.MODULE_ID, 'archivist') || {};
    const qd = flags.questData || {};
    const objectives = Array.isArray(qd.objectives)
      ? [...qd.objectives]
      : [];
    if (!objectives[idx]) return;
    objectives[idx] = { ...objectives[idx], ...patch };
    // Skip the full re-render here (would drop focus mid-edit); commit silently.
    const nextFlags = {
      ...flags,
      questData: { ...qd, objectives },
    };
    await this.document.setFlag(CONFIG.MODULE_ID, 'archivist', nextFlags);
    try {
      const apiKey = settingsManager.getApiKey?.();
      const archivistId = String(flags.archivistId || '');
      if (apiKey && archivistId) {
        await archivistApi.updateQuest(apiKey, archivistId, { objectives });
      }
    } catch (e) {
      console.warn('[Archivist Sync][V2] Failed to sync quest objective', e);
    }
  }

  /** Link an entity (Character/Item/Faction/Location) to this Quest via relatedEntityRefs. */
  async _linkQuestEntity(bucket, entityId, entityName) {
    const entityType = QuestPageSheetV2.BUCKET_TO_ENTITY_TYPE[bucket];
    if (!entityType) return;
    const flags =
      this.document?.getFlag?.(CONFIG.MODULE_ID, 'archivist') || {};
    const qd = flags.questData || {};
    const refs = Array.isArray(qd.relatedEntityRefs)
      ? [...qd.relatedEntityRefs]
      : [];
    if (
      refs.some(
        (r) =>
          String(r.entityId) === String(entityId) &&
          String(r.entityType).toLowerCase() === entityType
      )
    ) {
      return; // already linked
    }
    refs.push({
      entityType,
      entityId: String(entityId),
      entityNameSnapshot: entityName,
      label: entityName,
    });
    await this._commitQuestLinks(refs);
  }

  /** Unlink an entity from this Quest's relatedEntityRefs. */
  async _unlinkQuestEntity(entityType, entityId) {
    if (!game.user?.isGM) return;
    const flags =
      this.document?.getFlag?.(CONFIG.MODULE_ID, 'archivist') || {};
    const qd = flags.questData || {};
    const refs = (
      Array.isArray(qd.relatedEntityRefs) ? qd.relatedEntityRefs : []
    ).filter(
      (r) =>
        !(
          String(r.entityId) === String(entityId) &&
          String(r.entityType).toLowerCase() === String(entityType).toLowerCase()
        )
    );
    await this._commitQuestLinks(refs);
  }

  async _commitQuestLinks(relatedEntityRefs) {
    ArchivistBasePageSheetV2._invalidateQuestsCache();
    const flags =
      this.document?.getFlag?.(CONFIG.MODULE_ID, 'archivist') || {};
    const qd = { ...(flags.questData || {}), relatedEntityRefs };
    await this.document.setFlag(CONFIG.MODULE_ID, 'archivist', {
      ...flags,
      questData: qd,
    });
    try {
      const apiKey = settingsManager.getApiKey?.();
      const archivistId = String(flags.archivistId || '');
      if (apiKey && archivistId) {
        await archivistApi.updateQuest(apiKey, archivistId, {
          relatedEntityRefs,
        });
      }
    } catch (e) {
      console.warn('[Archivist Sync][V2] Failed to sync quest links', e);
    }
    this.render(false);
  }
}

export function sheetClassId(Cls) {
  return `archivist-sync.${Cls.name}`;
}
