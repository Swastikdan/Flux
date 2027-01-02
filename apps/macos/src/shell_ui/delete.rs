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
            (TitleKey::Show(_), 1) => "its episode file".to_string(),
            (TitleKey::Show(_), n) => format!("all {n} episode files"),
        };
        let is_show = matches!(&key, TitleKey::Show(_));
        let is_plural = is_show && paths.len() != 1;
        let move_note = if is_show {
            format!(
                "Flux moves {what} (and any empty season or show folders) for “{title}” to the Trash and removes it from your library. You can restore {} from the Trash in Finder.",
                if is_plural { "them" } else { "it" }
            )
        } else {
            format!(
                "Flux moves {what} for “{title}” to the Trash and removes it from your library. You can restore it from the Trash in Finder."
            )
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
            .child(crate::ui::surface::body(move_note))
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
        // Season and show folders left empty by the deletion go to the Trash too.
        if let TitleKey::Show(_) = key {
            let roots: Vec<PathBuf> = self
                .libraries
                .iter()
                .flat_map(|lib| lib.roots.iter().map(|r| r.path.clone()))
                .filter_map(|root| std::fs::canonicalize(root).ok())
                .collect();
            let mut candidates = std::collections::BTreeSet::<PathBuf>::new();
            for path in &removed {
                let Some(parent) = path.parent().and_then(|p| std::fs::canonicalize(p).ok()) else {
                    continue;
                };
                let Some(root) = roots
                    .iter()
                    .filter(|root| parent.starts_with(root) && parent != **root)
                    .max_by_key(|root| root.components().count())
                else {
                    continue;
                };
                let mut cursor = parent.as_path();
                while cursor.starts_with(root) && cursor != root.as_path() {
                    candidates.insert(cursor.to_path_buf());
                    let Some(next) = cursor.parent() else {
                        break;
                    };
                    cursor = next;
                }
            }
            let mut folders: Vec<PathBuf> = candidates.into_iter().collect();
            folders.sort_by_key(|p| std::cmp::Reverse(p.components().count()));
            for folder in folders {
                let empty = std::fs::symlink_metadata(&folder).is_ok_and(|meta| meta.is_dir())
                    && std::fs::read_dir(&folder)
                        .map(|mut entries| {
                            entries.all(|e| {
                                e.map(|e| {
                                    e.file_name().to_string_lossy().starts_with('.')
                                        && !e.file_type().is_ok_and(|t| t.is_dir())
                                })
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
            self.metadata_message = format!("Couldn’t move {failed} file{} to the Trash. Check that the drive is connected and not read-only.", if failed == 1 { "" } else { "s" });
        }
        if matches!(self.screen, Screen::Movie(_) | Screen::Show(_)) && failed == 0 {
            self.screen = Screen::Home;
        }
        self.reload_catalog(cx);
        window.focus(&self.focus_handle(), cx);
        cx.notify();
    }
}
