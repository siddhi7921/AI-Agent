import React from 'react';

interface DesignPreviewModalProps {
  imageUrl: string | null;
  onClose: () => void;
}

export const DesignPreviewModal: React.FC<DesignPreviewModalProps> = ({
  imageUrl,
  onClose,
}) => {
  if (!imageUrl) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-md p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Expanded design preview"
    >
      <div
        className="relative w-full max-w-3xl rounded-2xl border border-cyan-400/30 bg-slate-900 p-4 shadow-[0_25px_80px_rgba(6,182,212,0.28)] animate-msg-3d"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-3">
          <span className="text-xs font-semibold uppercase tracking-wider text-cyan-300">
            Generated Design Concept
          </span>
          <div className="flex items-center gap-2">
            <a
              href={imageUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1.5 text-xs font-medium rounded-lg bg-cyan-500/15 border border-cyan-400/40 text-cyan-200 hover:bg-cyan-500/25 transition-colors"
            >
              Open Raw SVG
            </a>
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-800 border border-white/10 text-slate-200 hover:bg-slate-700 transition-colors"
            >
              Close
            </button>
          </div>
        </div>
        <img
          src={imageUrl}
          alt="Expanded generated design"
          className="w-full h-auto rounded-xl border border-white/10 bg-slate-950"
        />
      </div>
    </div>
  );
};
