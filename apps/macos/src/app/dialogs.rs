//! Mirrors the view's dialog state into the GPUI Kit dialog layer.

use gpui_kit::{Context, Window};

use super::{KitDialog, PlayerView};

impl PlayerView {
    /// Which dialog the view's state asks for, most specific first.
    fn wanted_dialog(&self) -> Option<KitDialog> {
        if self.remap.is_some() {
            Some(KitDialog::Remap)
        } else if self.marker_editor.is_some() {
            Some(KitDialog::Marker)
        } else if self.add_library_open {
            Some(KitDialog::AddLibrary)
        } else if self.watch_target.is_some() {
            Some(KitDialog::Watchlist)
        } else if self.rating_target.is_some() {
            Some(KitDialog::Rating)
        } else if self.collection_picker && self.collection_target.is_some() {
            Some(KitDialog::Collection)
        } else if self.new_collection_open {
            Some(KitDialog::NewCollection)
        } else if self.delete_target.is_some() {
            Some(KitDialog::DeleteTitle)
        } else {
            None
        }
    }

    fn dialog_parts(
        &self,
        which: KitDialog,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> Option<crate::ui::controls::DialogParts> {
        match which {
            KitDialog::Remap => self.render_remap_dialog(window, cx),
            KitDialog::Marker => self.render_marker_editor(cx, window),
            KitDialog::AddLibrary => self.render_add_library(cx),
            KitDialog::Watchlist => self.render_watch_dialog(cx),
            KitDialog::Rating => self.render_rating_dialog(cx),
            KitDialog::Collection => self.render_collection_dialog(window, cx),
            KitDialog::NewCollection => self.render_new_collection_dialog(window, cx),
            KitDialog::DeleteTitle => self.render_delete_dialog(cx),
        }
    }

    /// Escape, the overlay or the close button dismissed `which`.
    fn dismiss_dialog_state(&mut self, which: KitDialog) {
        match which {
            KitDialog::Remap => self.remap = None,
            KitDialog::Marker => self.marker_editor = None,
            KitDialog::AddLibrary => self.add_library_open = false,
            KitDialog::Watchlist => self.watch_target = None,
            KitDialog::Rating => self.rating_target = None,
            KitDialog::Collection => {
                self.collection_picker = false;
                self.collection_target = None;
                self.collection_draft.clear();
            }
            KitDialog::NewCollection => {
                self.new_collection_open = false;
                self.collection_draft.clear();
            }
            KitDialog::DeleteTitle => self.delete_target = None,
        }
    }

    /// Opens or closes the Kit dialog to match the state flags. The dialog
    /// content is rebuilt from the view on every frame, so it stays live.
    pub(super) fn sync_kit_dialog(&mut self, window: &Window, cx: &mut Context<Self>) {
        use gpui_kit::component::WindowExt as _;
        let wanted = self.wanted_dialog();
        if wanted == self.kit_dialog {
            return;
        }
        let had = self.kit_dialog.is_some();
        self.kit_dialog = wanted;
        // Outside render: the dialog layer belongs to the window's Root.
        cx.defer_in(window, move |this, window, cx| {
            if had {
                window.close_dialog(cx);
            }
            let Some(which) = wanted.filter(|w| this.kit_dialog == Some(*w)) else {
                return;
            };
            let view = cx.entity().downgrade();
            window.open_dialog(cx, move |dialog, window, cx| {
                let Some(entity) = view.upgrade() else {
                    return dialog;
                };
                let parts = entity.update(cx, |this, cx| this.dialog_parts(which, window, cx));
                let Some(parts) = parts else { return dialog };
                let view = view.clone();
                crate::ui::controls::open_kit_dialog(dialog, parts).on_close(
                    move |_, window, cx| {
                        view.update(cx, |this: &mut PlayerView, cx: &mut Context<PlayerView>| {
                            if this.kit_dialog == Some(which) {
                                this.dismiss_dialog_state(which);
                                this.kit_dialog = None;
                                window.focus(&this.focus_handle(), cx);
                                cx.notify();
                            }
                        })
                        .ok();
                    },
                )
            });
        });
    }
}
