//! Deleting a title's files from disk, behind a confirmation dialog.

use std::path::PathBuf;

use gpui_kit::{div, prelude::*, px, AnyElement, Context, Window};

use crate::app::PlayerView;
use crate::catalog::TitleKey;
use crate::library_ui::Screen;
use crate::theme;
use crate::ui::icon::Icon;

impl PlayerView {
    /// The files a title owns: the movie file, or every episode of a show.
    fn title_paths(&self, key: &TitleKey) -> Vec<PathBuf> {
        match key {
            TitleKey::Movie(path) => vec![path.clone()],
            TitleKey::Show(show) => self
                .items
                .iter()
                .filter(|item| item.season.is_some() && item.show_key() == *show)
                .map(|item| item.path.clone())
                .collect(),
        }
    }

    pub(crate) fn render_delete_dialog(
        &self,
        cx: &mut Context<Self>,
    ) -> Option<crate::ui::controls::DialogParts> {
        let key = self.delete_target.clone()?;
        let paths = self.title_paths(&key);
        let title = self
            .title_view(&key)
            .map(|view| view.title)
            .unwrap_or_else(|| "this title".into());
        let what = match (&key, paths.len()) {
            (TitleKey::Movie(_), _) => "its video file".to_string(),
            (TitleKey::Show(_), 1) => "its 1 episode file".to_string(),
            (TitleKey::Show(_), n) => format!("all {n} episode files"),
        };
        let preview: Vec<AnyElement> = paths
            .iter()
            .take(4)
            .map(|path| {
                div()
                    .truncate()
                    .font_family("Menlo")
                    .text_size(px(11.))
                    .text_color(theme::muted())
                    .child(path.display().to_string())
                    .into_any_element()
            })
            .collect();
        let more = paths.len().saturating_sub(4);
        let body = div()
            .flex()
            .flex_col()
            .gap(px(10.))
            .child(crate::ui::surface::body(format!("Flux moves {what} for “{title}” to the Trash and removes it from your library. You can restore it from the Trash in Finder.")))
            .child(
                div()
                    .px(px(12.))
                    .py(px(10.))
                    .rounded(px(theme::RADIUS_LG))
                    .bg(theme::surface_secondary())
                    .flex()
                    .flex_col()
                    .gap(px(3.))
                    .children(preview)
                    .when(more > 0, |el| el.child(crate::ui::surface::caption(format!("and {more} more…")))),
            );
        let footer = div()
            .flex()
            .gap(px(8.))
            .child(
                self.button("delete-cancel", "Cancel", false)
                    .on_click(cx.listener(|this, _, window, cx| {
                        this.delete_target = None;
                        window.focus(&this.focus_handle(), cx);
                        cx.notify();
                    })),
            )
            .child(
                crate::ui::button::Button::new("delete-confirm", "Move to Trash")
                    .icon(Icon::Trash)
                    .danger()
                    .build()
                    .on_click(cx.listener(move |this, _, window, cx| {
                        this.delete_title(window, cx);
                    })),
            );
        Some(crate::ui::controls::dialog("Delete title", body, footer))
    }

    fn delete_title(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(key) = self.delete_target.take() else {
            return;
        };
        let paths = self.title_paths(&key);
        let mut removed = Vec::new();
        let mut failed = 0;
        for path in paths {
            if crate::assets::move_to_trash(&path) {
                removed.push(path);
            } else {
                failed += 1;
            }
        }
        // A show folder left empty by the deletion goes to the Trash too.
        if let TitleKey::Show(_) = key {
            let mut folders: Vec<PathBuf> = removed
                .iter()
                .filter_map(|p| p.parent().map(PathBuf::from))
                .collect();
            folders.sort();
            folders.dedup();
            for folder in folders {
                let empty = std::fs::read_dir(&folder)
                    .map(|mut entries| {
                        entries.all(|e| {
                            e.map(|e| e.file_name().to_string_lossy().starts_with('.'))
                                .unwrap_or(false)
                        })
                    })
                    .unwrap_or(false);
                if empty {
                    crate::assets::move_to_trash(&folder);
                }
            }
        }
        self.catalog.delete_items(&removed);
        if failed > 0 {
            self.metadata_message = format!("Couldn’t move {failed} file{} to the Trash. Check that the drive is connected and writable.", if failed == 1 { "" } else { "s" });
        }
        if matches!(self.screen, Screen::Movie(_) | Screen::Show(_)) && failed == 0 {
            self.screen = Screen::Home;
        }
        self.reload_catalog(cx);
        window.focus(&self.focus_handle(), cx);
        cx.notify();
    }
}
