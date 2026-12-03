"use client";

import React, { useMemo, useState } from "react";
import { Plus, Pencil, Trash2, Eye, RotateCcw, ImagePlus, X, Megaphone } from "lucide-react";
import { useStore } from "@/lib/store";
import { PopupCard } from "@/components/popups/PopupHost";
import type { Popup, PopupFrequency, PopupPlacement } from "@/lib/types";

const DURATIONS = [5, 8, 10, 15];
const DELAYS = [0, 2, 5, 10];

const FREQUENCY_LABEL: Record<PopupFrequency, string> = {
  session: "Once per visit",
  once: "Only once per visitor",
  always: "Every page load",
};

const PLACEMENT_LABEL: Record<PopupPlacement, string> = {
  all: "All pages",
  home: "Home page only",
};

const LINK_OPTIONS = [
  { value: "/shop", label: "All pieces" },
  { value: "/category/abayas", label: "Abayas" },
  { value: "/category/three-piece-sets", label: "Three-piece sets" },
  { value: "/category/corsets", label: "Corsets & belts" },
  { value: "/drops", label: "New drop" },
  { value: "/style-finder", label: "Style finder" },
  { value: "/journal", label: "Journal" },
  { value: "/contact", label: "Contact us" },
];

const todayISO = () => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

function statusOf(p: Popup): { label: string; tone: "live" | "scheduled" | "off" | "ended" } {
  if (!p.active) return { label: "Off", tone: "off" };
  const today = todayISO();
  if (p.endDate && today > p.endDate) return { label: "Ended", tone: "ended" };
  if (p.startDate && today < p.startDate) return { label: `Starts ${p.startDate}`, tone: "scheduled" };
  return { label: "Live", tone: "live" };
}

const TONE_CLASS = {
  live: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  scheduled: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  off: "bg-surface-2 text-muted",
  ended: "bg-surface-2 text-muted",
};

const emptyPopup = (): Popup => ({
  id: `popup-${Date.now().toString(36)}`,
  title: "",
  message: "",
  imageUrl: "",
  ctaLabel: "",
  ctaHref: "/shop",
  durationSec: 5,
  delaySec: 2,
  placement: "all",
  frequency: "session",
  startDate: "",
  endDate: "",
  active: true,
  createdAt: new Date().toISOString(),
});

/** Shrinks an uploaded photo so it fits comfortably in browser storage */
function resizeImage(file: File, maxSide = 1200): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Couldn't read that file."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("That file isn't an image we can use. Try a JPG or PNG."));
      img.onload = () => {
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext("2d");
        if (!ctx) return reject(new Error("Couldn't process the image."));
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.82));
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  });
}

export function PopupsManager() {
  const { popups, savePopup, deletePopup, togglePopup } = useStore();
  const [editing, setEditing] = useState<Popup | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [previewKey, setPreviewKey] = useState(0);
  const [previewing, setPreviewing] = useState<Popup | null>(null);
  const [imageError, setImageError] = useState("");
  const [savedNote, setSavedNote] = useState("");

  const linkIsCustom = useMemo(
    () => !!editing && !!editing.ctaHref && !LINK_OPTIONS.some((o) => o.value === editing.ctaHref),
    [editing]
  );

  const startNew = () => {
    setEditing(emptyPopup());
    setIsNew(true);
    setErrors({});
    setImageError("");
    setPreviewKey((k) => k + 1);
  };

  const startEdit = (p: Popup) => {
    setEditing({ ...p });
    setIsNew(false);
    setErrors({});
    setImageError("");
    setPreviewKey((k) => k + 1);
  };

  const update = (patch: Partial<Popup>) => {
    setEditing((e) => (e ? { ...e, ...patch } : e));
    // Clear an error as soon as its field is edited
    setErrors((prev) => {
      const keys = Object.keys(patch).filter((k) => prev[k]);
      if (!keys.length) return prev;
      const next = { ...prev };
      keys.forEach((k) => delete next[k]);
      return next;
    });
  };

  const validate = (p: Popup) => {
    const next: Record<string, string> = {};
    if (!p.title.trim()) next.title = "Add a title.";
    if (p.ctaLabel?.trim() && !p.ctaHref?.trim()) next.ctaHref = "Choose where the button goes.";
    if (p.ctaHref?.trim() && !p.ctaHref.startsWith("/") && !/^https?:\/\/[^/\s]+\.[^\s]+/.test(p.ctaHref))
      next.ctaHref = "Use a page on this site (starting with /) or a full https:// link.";
    if (p.startDate && p.endDate && p.endDate < p.startDate) next.endDate = "End date must be on or after the start date.";
    return next;
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const clean: Popup = {
      ...editing,
      title: editing.title.trim(),
      message: editing.message.trim(),
      ctaLabel: editing.ctaLabel?.trim() || "",
      ctaHref: editing.ctaLabel?.trim() ? editing.ctaHref?.trim() : "",
    };
    const v = validate(clean);
    setErrors(v);
    if (Object.keys(v).length) return;
    savePopup(clean);
    setSavedNote(isNew ? `“${clean.title}” added.` : `“${clean.title}” saved.`);
    setTimeout(() => setSavedNote(""), 3500);
    setEditing(null);
  };

  const handleImage = async (file?: File) => {
    setImageError("");
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setImageError("That file isn't an image. Try a JPG or PNG.");
      return;
    }
    try {
      const url = await resizeImage(file);
      update({ imageUrl: url });
      setPreviewKey((k) => k + 1);
    } catch (err) {
      setImageError((err as Error).message);
    }
  };

  // ---------- Editor ----------
  if (editing) {
    return (
      <form onSubmit={handleSave} className="p-6 rounded-2xl bg-surface border border-border space-y-6" noValidate>
        <div className="adm-section-head border-b border-border pb-4">
          <div>
            <h2 className="font-serif text-2xl font-medium text-text">{isNew ? "New pop-up" : "Edit pop-up"}</h2>
            <p className="text-sm text-muted">Changes show in the preview as you type.</p>
          </div>
          <div className="adm-actions">
            <button type="submit" className="adm-btn adm-btn-primary">
              {isNew ? "Add pop-up" : "Save changes"}
            </button>
            <button type="button" className="adm-btn adm-btn-secondary" onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_minmax(0,460px)] gap-8 items-start">
          {/* Fields */}
          <div className="space-y-6">
            <fieldset className="space-y-4">
              <legend className="text-base font-semibold text-text mb-1">Content</legend>
              <div>
                <label htmlFor="pp-title">Title</label>
                <input
                  id="pp-title"
                  type="text"
                  maxLength={70}
                  value={editing.title}
                  onChange={(e) => update({ title: e.target.value })}
                  aria-invalid={!!errors.title}
                  aria-describedby={errors.title ? "pp-title-err" : undefined}
                  placeholder="e.g. The Eid edit is here"
                />
                {errors.title && <p id="pp-title-err" className="adm-error">{errors.title}</p>}
              </div>
              <div>
                <label htmlFor="pp-message">Message</label>
                <textarea
                  id="pp-message"
                  maxLength={220}
                  value={editing.message}
                  onChange={(e) => update({ message: e.target.value })}
                  placeholder="One or two short sentences."
                />
                <p className="adm-help">{editing.message.length}/220 characters. Keep it short: visitors only have a few seconds.</p>
              </div>

              <div>
                <label htmlFor="pp-image-url">Image (optional)</label>
                <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
                  {editing.imageUrl ? (
                    <div className="relative w-24 h-24 shrink-0 rounded-lg overflow-hidden border border-border bg-surface-2">
                      <img loading="lazy" decoding="async" src={editing.imageUrl} alt="" className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() => update({ imageUrl: "" })}
                        className="absolute top-1 right-1 p-1 rounded-full bg-surface/90 border border-border"
                        aria-label="Remove image"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ) : null}
                  <div className="flex-1 min-w-0 space-y-2">
                    <label className="adm-btn adm-btn-secondary cursor-pointer w-full sm:w-auto">
                      <ImagePlus className="h-4 w-4" aria-hidden="true" />
                      <span>Upload image</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="sr"
                        onChange={(e) => handleImage(e.target.files?.[0])}
                      />
                    </label>
                    <input
                      id="pp-image-url"
                      type="url"
                      value={editing.imageUrl?.startsWith("data:") ? "" : editing.imageUrl || ""}
                      onChange={(e) => update({ imageUrl: e.target.value })}
                      placeholder="…or paste an image link (https://)"
                    />
                  </div>
                </div>
                {imageError ? (
                  <p className="adm-error">{imageError}</p>
                ) : (
                  <p className="adm-help">Without an image, the pop-up shows the Simply Nooré emblem.</p>
                )}
              </div>
            </fieldset>

            <fieldset className="space-y-4">
              <legend className="text-base font-semibold text-text mb-1">Button (optional)</legend>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="pp-cta">Button text</label>
                  <input
                    id="pp-cta"
                    type="text"
                    maxLength={28}
                    value={editing.ctaLabel || ""}
                    onChange={(e) => update({ ctaLabel: e.target.value })}
                    placeholder="e.g. Shop the edit"
                  />
                </div>
                <div>
                  <label htmlFor="pp-link">Goes to</label>
                  <select
                    id="pp-link"
                    value={linkIsCustom ? "custom" : editing.ctaHref || "/shop"}
                    onChange={(e) => update({ ctaHref: e.target.value === "custom" ? "https://" : e.target.value })}
                    disabled={!editing.ctaLabel?.trim()}
                  >
                    {LINK_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                    <option value="custom">Another link…</option>
                  </select>
                </div>
              </div>
              {linkIsCustom && editing.ctaLabel?.trim() && (
                <div>
                  <label htmlFor="pp-link-custom">Link</label>
                  <input
                    id="pp-link-custom"
                    type="text"
                    value={editing.ctaHref || ""}
                    onChange={(e) => update({ ctaHref: e.target.value })}
                    placeholder="/product/… or https://…"
                    aria-invalid={!!errors.ctaHref}
                  />
                </div>
              )}
              {errors.ctaHref && <p className="adm-error">{errors.ctaHref}</p>}
            </fieldset>

            <fieldset className="space-y-4">
              <legend className="text-base font-semibold text-text mb-1">Timing</legend>
              <div>
                <span className="adm-label" id="pp-duration-label">Stays on screen for</span>
                <div className="adm-segmented" role="radiogroup" aria-labelledby="pp-duration-label">
                  {DURATIONS.map((d) => (
                    <button
                      key={d}
                      type="button"
                      role="radio"
                      aria-checked={editing.durationSec === d}
                      onClick={() => {
                        update({ durationSec: d });
                        setPreviewKey((k) => k + 1);
                      }}
                    >
                      {d} sec{d === 5 ? " · recommended" : ""}
                    </button>
                  ))}
                </div>
                <p className="adm-help">Visitors can skip at any time. The timer pauses while they hover or tap into the pop-up.</p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="pp-delay">Appears after</label>
                  <select
                    id="pp-delay"
                    value={editing.delaySec}
                    onChange={(e) => update({ delaySec: Number(e.target.value) })}
                  >
                    {DELAYS.map((d) => (
                      <option key={d} value={d}>
                        {d === 0 ? "Straight away" : `${d} seconds on the page`}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="pp-frequency">How often</label>
                  <select
                    id="pp-frequency"
                    value={editing.frequency}
                    onChange={(e) => update({ frequency: e.target.value as PopupFrequency })}
                  >
                    {(Object.keys(FREQUENCY_LABEL) as PopupFrequency[]).map((f) => (
                      <option key={f} value={f}>
                        {FREQUENCY_LABEL[f]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="pp-placement">Show on</label>
                  <select
                    id="pp-placement"
                    value={editing.placement}
                    onChange={(e) => update({ placement: e.target.value as PopupPlacement })}
                  >
                    {(Object.keys(PLACEMENT_LABEL) as PopupPlacement[]).map((p) => (
                      <option key={p} value={p}>
                        {PLACEMENT_LABEL[p]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex flex-col justify-end">
                  <label className="adm-switch">
                    <input
                      type="checkbox"
                      checked={editing.active}
                      onChange={(e) => update({ active: e.target.checked })}
                    />
                    <span className="adm-switch-track" aria-hidden="true" />
                    <span>{editing.active ? "On: shows on the website" : "Off: saved but hidden"}</span>
                  </label>
                </div>
                <div>
                  <label htmlFor="pp-start">Start date (optional)</label>
                  <input
                    id="pp-start"
                    type="date"
                    value={editing.startDate || ""}
                    onChange={(e) => update({ startDate: e.target.value })}
                  />
                </div>
                <div>
                  <label htmlFor="pp-end">End date (optional)</label>
                  <input
                    id="pp-end"
                    type="date"
                    value={editing.endDate || ""}
                    min={editing.startDate || undefined}
                    onChange={(e) => update({ endDate: e.target.value })}
                    aria-invalid={!!errors.endDate}
                  />
                  {errors.endDate && <p className="adm-error">{errors.endDate}</p>}
                </div>
              </div>
              <p className="adm-help">Pop-ups never appear in the admin panel, at checkout or on the order confirmation page.</p>
            </fieldset>
          </div>

          {/* Live preview */}
          <div className="xl:sticky xl:top-6 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <p className="text-base font-semibold text-text">Preview</p>
              <button type="button" className="adm-btn adm-btn-secondary" onClick={() => setPreviewKey((k) => k + 1)}>
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                Replay
              </button>
            </div>
            <PopupCard
              key={previewKey}
              popup={{ ...editing, title: editing.title || "Your title", id: `preview-${previewKey}` }}
              onClose={() => setPreviewKey((k) => k + 1)}
              preview
            />
          </div>
        </div>
      </form>
    );
  }

  // ---------- List ----------
  return (
    <div className="p-6 rounded-2xl bg-surface border border-border space-y-5">
      <div className="adm-section-head">
        <div>
          <h2 className="font-serif text-2xl font-medium text-text">All pop-ups</h2>
          <p className="text-sm text-muted">If more than one is live, visitors see the newest one first.</p>
        </div>
        <div className="adm-actions">
          <button type="button" onClick={startNew} className="adm-btn adm-btn-primary">
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add pop-up
          </button>
        </div>
      </div>

      {savedNote && (
        <p role="status" className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-sm">
          {savedNote}
        </p>
      )}

      {popups.length === 0 ? (
        <div className="py-14 text-center border border-dashed border-border rounded-xl">
          <Megaphone className="h-6 w-6 mx-auto text-muted" aria-hidden="true" />
          <p className="mt-3 text-text font-medium">No pop-ups yet</p>
          <p className="text-sm text-muted mt-1">Add one to announce a new drop, a sale or delivery cut-offs.</p>
          <button type="button" onClick={startNew} className="adm-btn adm-btn-primary mt-5">
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add pop-up
          </button>
        </div>
      ) : (
        <ul className="divide-y divide-border border border-border rounded-xl overflow-hidden">
          {popups.map((p) => {
            const st = statusOf(p);
            return (
              <li key={p.id} className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4 p-4 bg-surface">
                <div className="flex items-start gap-3 flex-1 min-w-0">
                  <div className="w-14 h-14 shrink-0 rounded-lg overflow-hidden border border-border bg-[#F1D6BD] grid place-items-end">
                    {p.imageUrl ? (
                      <img loading="lazy" decoding="async" src={p.imageUrl} alt="" className="w-full h-full object-cover" />
                    ) : (
                      <Megaphone className="h-5 w-5 m-auto text-[#2A1E17]" aria-hidden="true" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium text-text truncate">{p.title}</p>
                      <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${TONE_CLASS[st.tone]}`}>{st.label}</span>
                    </div>
                    <p className="text-sm text-muted mt-0.5">
                      {p.durationSec} sec · {PLACEMENT_LABEL[p.placement]} · {FREQUENCY_LABEL[p.frequency]}
                      {p.endDate ? ` · until ${p.endDate}` : ""}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 sm:shrink-0">
                  <label className="adm-switch" title={p.active ? "Turn off" : "Turn on"}>
                    <input type="checkbox" checked={p.active} onChange={() => togglePopup(p.id)} />
                    <span className="adm-switch-track" aria-hidden="true" />
                    <span className="sr">{p.active ? `Turn off ${p.title}` : `Turn on ${p.title}`}</span>
                  </label>
                  <button type="button" className="adm-icon-btn" onClick={() => setPreviewing(p)} aria-label={`Preview ${p.title}`}>
                    <Eye className="h-4 w-4" />
                  </button>
                  <button type="button" className="adm-icon-btn" onClick={() => startEdit(p)} aria-label={`Edit ${p.title}`}>
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    className="adm-icon-btn adm-icon-btn-danger"
                    onClick={() => {
                      if (confirm(`Delete “${p.title}”? This can't be undone.`)) deletePopup(p.id);
                    }}
                    aria-label={`Delete ${p.title}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* Full-screen preview exactly as visitors see it */}
      {previewing && <PreviewOverlay popup={previewing} onDone={() => setPreviewing(null)} />}
    </div>
  );
}

function PreviewOverlay({ popup, onDone }: { popup: Popup; onDone: () => void }) {
  const [leaving, setLeaving] = useState(false);
  const close = React.useCallback(() => {
    setLeaving(true);
    setTimeout(onDone, 320);
  }, [onDone]);
  return <PopupCard popup={{ ...popup, id: `full-preview-${popup.id}` }} leaving={leaving} onClose={close} />;
}
