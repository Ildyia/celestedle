// Fenêtre « Reply » de l'admin : une lettre personnelle à un joueur (auteur
// d'un report ou d'une suggestion), qui arrive dans sa boîte aux lettres.
// send({ title, body }) envoie ; la fenêtre se ferme si tout va bien.
import { el } from "../dom.js";
import { renderLetter } from "../letter-format.js";

// publicOption : case « montrer aussi cette réponse à tout le monde » (reports)
export function openReply({ heading, context, title, body = "", send, publicOption = false }) {
  const titleInput = el("input", { className: "bug-input", attrs: { type: "text", id: "reply-title", maxlength: "120", value: title } });
  const bodyInput = el("textarea", { className: "bug-input", attrs: { id: "reply-body", rows: "8", maxlength: "4000", required: true } });
  bodyInput.value = body;
  const preview = el("div", { className: "mail-preview reply-preview" });
  const error = el("p", { className: "form-error" });
  const submit = el("button", { className: "btn-primary", text: "Send to their mailbox", attrs: { type: "submit" } });
  const publicBox = publicOption ? el("input", { attrs: { type: "checkbox", id: "reply-public" } }) : null;
  const hint = el("p", { className: "small-subtext" });
  const renderHint = () => {
    hint.textContent = publicBox?.checked
      ? "This player gets the letter, and every player sees its text under the report (without their name)."
      : 'Only this player sees it. Same formatting as the mailbox: "- " lists, **bold**, *italic*, [text](https://link).';
  };
  publicBox?.addEventListener("change", renderHint);
  renderHint();

  const renderPreview = () =>
    preview.replaceChildren(
      el("h2", { text: titleInput.value.trim() || title }),
      ...(bodyInput.value.trim() ? renderLetter(bodyInput.value) : [el("p", { className: "small-subtext", text: "Your answer shows up here as you write it." })])
    );
  titleInput.addEventListener("input", renderPreview);
  bodyInput.addEventListener("input", renderPreview);

  const close = () => {
    overlay.remove();
    document.removeEventListener("keydown", onKey);
  };
  const onKey = (e) => e.key === "Escape" && close();

  const form = el("form", { className: "rules-content bug-modal-content reply-dialog", attrs: { role: "dialog", "aria-modal": "true", "aria-labelledby": "reply-heading" } }, [
    el("h2", { attrs: { id: "reply-heading" }, text: heading }),
    context ? el("p", { className: "small-subtext reply-context", text: context }) : null,
    el("div", { className: "form-group" }, [el("label", { text: "Title", attrs: { for: "reply-title" } }), titleInput]),
    el("div", { className: "form-group" }, [
      el("label", { text: "Letter", attrs: { for: "reply-body" } }),
      bodyInput,
      hint
    ]),
    publicBox
      ? el("div", { className: "form-group form-inline" }, [
          publicBox,
          el("label", {
            attrs: { for: "reply-public" },
            text: "Also show this letter's text to everyone, as the report's public answer (players see it before reporting the same thing)"
          })
        ])
      : null,
    preview,
    error,
    el("div", { className: "modal-actions" }, [
      el("button", { className: "btn-secondary", text: "Cancel", attrs: { type: "button" }, on: { click: close } }),
      submit
    ])
  ]);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    submit.disabled = true;
    error.textContent = "";
    try {
      await send({ title: titleInput.value.trim(), body: bodyInput.value, ...(publicBox ? { isPublic: publicBox.checked } : {}) });
      close();
    } catch (err) {
      error.textContent = err.message;
      submit.disabled = false;
    }
  });

  const overlay = el("div", { className: "rules-modal" }, [form]);
  overlay.addEventListener("click", (e) => e.target === overlay && close());
  document.addEventListener("keydown", onKey);
  document.body.append(overlay);
  renderPreview();
  bodyInput.focus();
}

/**
 * Ce qui a déjà été envoyé (réponses, lettre « fixed »), lu ou non. Chaque
 * lettre s'ouvre en lecture : toute l'équipe voit ce qui a été répondu.
 */
export function repliesNote(replies = []) {
  if (!replies.length) return null;
  return el(
    "div",
    { className: "small-subtext reply-note" },
    [
      "✉ ",
      ...replies.flatMap((r, i) => [
        i ? " · " : null,
        el("button", {
          className: "reply-link",
          text: `${r.auto ? "Fixed letter" : "Reply"} ${r.read ? "read" : "not read yet"}`,
          attrs: { type: "button", title: r.body ? "Read this letter" : "" },
          on: { click: () => r.body && showLetter(r) }
        })
      ])
    ]
  );
}

// Une lettre déjà envoyée, en lecture seule
function showLetter(letter) {
  const close = () => {
    overlay.remove();
    document.removeEventListener("keydown", onKey);
  };
  const onKey = (e) => e.key === "Escape" && close();
  // Sans auteur : une lettre automatique (report corrigé, tag ajouté)
  const by = letter.authorName ? `Written by ${letter.authorName}` : letter.auto ? "Sent automatically when the report was marked fixed" : "Sent automatically";
  const box = el("div", { className: "rules-content bug-modal-content reply-dialog", attrs: { role: "dialog", "aria-modal": "true", "aria-label": letter.title } }, [
    el("p", { className: "small-subtext", text: `${by} · ${String(letter.createdAt).slice(0, 16).replace("T", " ")} · ${letter.read ? "read" : "not read yet"}` }),
    el("div", { className: "mail-preview reply-preview" }, [el("h2", { text: letter.title }), ...renderLetter(letter.body)]),
    el("div", { className: "modal-actions" }, [el("button", { className: "btn-secondary", text: "Close", attrs: { type: "button" }, on: { click: close } })])
  ]);
  const overlay = el("div", { className: "rules-modal" }, [box]);
  overlay.addEventListener("click", (e) => e.target === overlay && close());
  document.addEventListener("keydown", onKey);
  document.body.append(overlay);
}
