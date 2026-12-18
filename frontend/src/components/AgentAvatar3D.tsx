import React, { useState } from 'react';

interface HoloCube3DProps {
  fast?: boolean;
  sizeClass?: string;
}

export const HoloCube3D: React.FC<HoloCube3DProps> = ({
  fast = false,
  sizeClass = 'w-5 h-5',
}) => {
  return (
    <div className={`cube-3d-scene ${sizeClass} shrink-0`} aria-hidden="true">
      <div className={`cube-3d ${fast ? 'cube-3d-fast' : ''}`}>
        <span className="cube-face cube-face-front rounded-[3px]" />
        <span className="cube-face cube-face-back rounded-[3px]" />
        <span className="cube-face cube-face-right rounded-[3px]" />
        <span className="cube-face cube-face-left rounded-[3px]" />
        <span className="cube-face cube-face-top rounded-[3px]" />
        <span className="cube-face cube-face-bottom rounded-[3px]" />
      </div>
    </div>
  );
};

interface AgentAvatar3DProps {
  isThinking?: boolean;
  isDesignMode?: boolean;
  compact?: boolean;
}

export const AgentAvatar3D: React.FC<AgentAvatar3DProps> = ({
  isThinking = false,
  isDesignMode = false,
  compact = false,
}) => {
  const [tilt, setTilt] = useState({ rx: 0, ry: 0 });
  const [imgFailed, setImgFailed] = useState(false);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width - 0.5;
    const py = (e.clientY - rect.top) / rect.height - 0.5;
    setTilt({
      rx: Number((-py * 22).toFixed(2)),
      ry: Number((px * 22).toFixed(2)),
    });
  };

  const handleMouseLeave = () => {
    setTilt({ rx: 0, ry: 0 });
  };

  if (compact) {
    return (
      <div className="relative h-10 w-10 shrink-0 perspective-1000">
        <div
          className={`relative h-full w-full preserve-3d ${isThinking ? 'orbit-fast' : ''}`}
        >
          <div className="orbit-ring-a absolute -inset-1.5 rounded-full border border-cyan-400/50 pointer-events-none" />
          <div className="orbit-ring-b absolute -inset-1 rounded-full border border-indigo-400/45 pointer-events-none" />
          {!imgFailed ? (
            <img
              src="/agent-avatar.jpg"
              alt="AI Agent Avatar"
              onError={() => setImgFailed(true)}
              className="h-full w-full rounded-full object-cover border border-cyan-400/60 shadow-[0_0_16px_rgba(34,211,238,0.35)]"
            />
          ) : (
            <div className="h-full w-full rounded-full bg-gradient-to-br from-cyan-500 to-indigo-600 flex items-center justify-center text-xs font-bold text-white">
              AI
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className={`relative mx-auto flex items-center justify-center select-none perspective-1000 ${
        isThinking ? 'orbit-fast' : ''
      }`}
      style={{ width: 210, height: 210 }}
    >
      {/* Ambient radial glow */}
      <div
        className={`absolute inset-4 rounded-full blur-2xl transition-all duration-500 ${
          isThinking
            ? 'bg-cyan-400/35 scale-110'
            : isDesignMode
              ? 'bg-fuchsia-500/25'
              : 'bg-indigo-500/25'
        }`}
      />

      {/* Interactive 3D tilt group */}
      <div
        className="relative flex items-center justify-center w-full h-full preserve-3d transition-transform duration-200 ease-out"
        style={{
          transform: `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`,
        }}
      >
        {/* Gyroscopic 3D orbital rings */}
        <div className="orbit-ring-a absolute inset-1 rounded-full border-2 border-cyan-400/45 shadow-[0_0_18px_rgba(34,211,238,0.28)] pointer-events-none" />
        <div className="orbit-ring-b absolute inset-3 rounded-full border border-indigo-400/50 pointer-events-none" />
        <div className="orbit-ring-c absolute inset-0 rounded-full border border-fuchsia-400/30 pointer-events-none" />

        {/* Floating AI Agent generated portrait */}
        <div
          className="animate-float-3d relative h-36 w-36 rounded-2xl overflow-hidden border border-cyan-300/40 bg-slate-900/90 shadow-[0_20px_50px_rgba(8,145,178,0.35)]"
          style={{ transform: 'translateZ(26px)' }}
        >
          {!imgFailed ? (
            <img
              src="/agent-avatar.jpg"
              alt="AI Agent 3D Portrait"
              onError={() => setImgFailed(true)}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="h-full w-full bg-gradient-to-br from-cyan-500 via-indigo-600 to-fuchsia-600 flex items-center justify-center text-2xl font-bold text-white">
              AI
            </div>
          )}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950/60 via-transparent to-cyan-300/10" />
          <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between px-2 py-1 rounded-lg bg-slate-950/75 backdrop-blur-md border border-white/10">
            <span className="text-[10px] font-semibold tracking-wider uppercase text-cyan-300">
              {isThinking ? 'Synthesizing' : isDesignMode ? 'Design Core' : 'Neural Core'}
            </span>
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                isThinking ? 'bg-cyan-400 animate-ping' : 'bg-emerald-400'
              }`}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
