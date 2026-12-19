import React, { useEffect, useRef, useState } from 'react';

export type CameraPreset = 'front' | 'isometric' | 'orbit';
export type ShaderIntensity = 'low' | 'normal' | 'high';
export type AgentExecState = 'ready' | 'thinking' | 'tool_call' | 'rendering' | 'error';

export interface HolographicCanvasProps {
  cameraPreset: CameraPreset;
  resetCounter: number;
  shaderIntensity: ShaderIntensity;
  agentState: AgentExecState;
  isDesignMode?: boolean;
}

const VERTEX_SHADER_SRC = `
  attribute vec2 a_position;
  void main() {
    gl_Position = vec4(a_position, 0.0, 1.0);
  }
`;

const FRAGMENT_SHADER_SRC = `
  precision mediump float;

  uniform vec2 u_resolution;
  uniform float u_time;
  uniform float u_yaw;
  uniform float u_pitch;
  uniform float u_zoom;
  uniform float u_intensity;
  uniform float u_energy;
  uniform float u_design;
  uniform float u_mobile;

  mat2 rot(float a) {
    float c = cos(a), s = sin(a);
    return mat2(c, -s, s, c);
  }

  float sdRing(vec3 p, float radius, float thickness) {
    vec2 q = vec2(length(p.xz) - radius, p.y);
    return length(q) - thickness;
  }

  void main() {
    vec2 uv = (gl_FragCoord.xy - 0.5 * u_resolution.xy) / min(u_resolution.x, u_resolution.y);
    vec3 col = vec3(0.01, 0.025, 0.075);

    // Subtle radial studio backdrop
    float radial = length(uv);
    vec3 baseCyan = vec3(0.08, 0.78, 0.92);
    vec3 baseIndigo = vec3(0.39, 0.40, 0.95);
    vec3 baseFuchsia = vec3(0.91, 0.47, 0.98);
    vec3 accent = mix(baseCyan, baseFuchsia, u_design * 0.65);

    col += mix(accent, baseIndigo, smoothstep(0.0, 0.9, radial)) * (0.14 * u_intensity) * exp(-radial * 2.1);

    // Perspective holographic grid floor
    if (uv.y < -0.02) {
      float depth = 0.28 / abs(uv.y + 0.02);
      vec2 gridUv = vec2(uv.x * depth * 1.4, depth - u_time * (0.4 + u_energy * 0.6));
      vec2 grid = abs(fract(gridUv - 0.5) - 0.5) / fwidth(gridUv + 0.0001);
      float line = 1.0 - min(min(grid.x, grid.y), 1.0);
      float fade = exp(-depth * 0.22) * smoothstep(-0.02, -0.22, uv.y);
      col += accent * line * fade * (0.28 * u_intensity);
    }

    // Ray camera setup
    vec3 ro = vec3(0.0, 0.0, u_zoom);
    vec3 rd = normalize(vec3(uv, -1.65));

    ro.yz *= rot(u_pitch);
    rd.yz *= rot(u_pitch);
    ro.xz *= rot(u_yaw);
    rd.xz *= rot(u_yaw);

    // Lightweight volumetric sphere + gyroscopic rings
    float t = 0.0;
    float glow = 0.0;
    int maxSteps = u_mobile > 0.5 ? 20 : 32;

    for (int i = 0; i < 32; i++) {
      if (i >= maxSteps) break;
      vec3 p = ro + rd * t;

      float pulse = sin(u_time * (2.2 + u_energy * 3.0) + p.y * 5.0) * 0.025;
      float coreDist = length(p) - (0.34 + pulse);

      vec3 rp1 = p;
      rp1.xy *= rot(0.55 + u_time * (0.35 + u_energy * 0.7));
      rp1.yz *= rot(1.1);
      float r1 = sdRing(rp1, 0.64, 0.012);

      vec3 rp2 = p;
      rp2.xz *= rot(0.9 - u_time * (0.28 + u_energy * 0.55));
      rp2.xy *= rot(-0.85);
      float r2 = sdRing(rp2, 0.76, 0.010);

      vec3 rp3 = p;
      rp3.yz *= rot(0.4 + u_time * (0.22 + u_energy * 0.45));
      rp3.xz *= rot(0.75);
      float r3 = sdRing(rp3, 0.88, 0.008);

      float d = min(coreDist, min(r1, min(r2, r3)));

      // Accumulate hologram glow
      glow += 0.016 / (0.04 + abs(coreDist) * 2.4);
      glow += 0.010 / (0.025 + abs(r1) * 4.5);
      glow += 0.008 / (0.025 + abs(r2) * 5.0);
      if (u_intensity > 0.75) {
        glow += 0.006 / (0.03 + abs(r3) * 5.5);
      }

      if (d < 0.004 || t > 5.0) break;
      t += max(d * 0.7, 0.04);
    }

    // Scanline hologram overlay
    float scan = 0.88 + 0.12 * sin(gl_FragCoord.y * 0.85 - u_time * 6.0);
    col += mix(accent, baseIndigo, 0.32) * glow * 0.095 * u_intensity * scan;

    // Central bright core highlight
    float coreHalo = exp(-length(uv) * 5.2) * (0.35 + u_energy * 0.25) * u_intensity;
    col += vec3(0.62, 0.94, 1.0) * coreHalo;

    gl_FragColor = vec4(col, 1.0);
  }
`;

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

const PRESET_ANGLES: Record<CameraPreset, { yaw: number; pitch: number; zoom: number }> = {
  front: { yaw: 0, pitch: 0.08, zoom: 2.35 },
  isometric: { yaw: 0.78, pitch: 0.42, zoom: 2.65 },
  orbit: { yaw: 0.25, pitch: 0.22, zoom: 2.45 },
};

const INTENSITY_VALUE: Record<ShaderIntensity, number> = {
  low: 0.55,
  normal: 1.0,
  high: 1.4,
};

const HolographicCanvasInner: React.FC<HolographicCanvasProps> = ({
  cameraPreset,
  resetCounter,
  shaderIntensity,
  agentState,
  isDesignMode = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [webglStatus, setWebglStatus] = useState<'ready' | 'lost' | 'fallback'>('ready');

  const propsRef = useRef({
    cameraPreset,
    shaderIntensity,
    agentState,
    isDesignMode,
  });
  propsRef.current = { cameraPreset, shaderIntensity, agentState, isDesignMode };

  const orbitRef = useRef({
    yaw: PRESET_ANGLES.front.yaw,
    pitch: PRESET_ANGLES.front.pitch,
    zoom: PRESET_ANGLES.front.zoom,
    dragging: false,
    lastX: 0,
    lastY: 0,
  });

  useEffect(() => {
    const target = PRESET_ANGLES[cameraPreset];
    orbitRef.current.yaw = target.yaw;
    orbitRef.current.pitch = target.pitch;
    orbitRef.current.zoom = target.zoom;
  }, [cameraPreset, resetCounter]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let rafId = 0;
    let disposed = false;
    let gl: WebGLRenderingContext | null = null;
    let program: WebGLProgram | null = null;
    let vertexShader: WebGLShader | null = null;
    let fragmentShader: WebGLShader | null = null;
    let positionBuffer: WebGLBuffer | null = null;

    const cleanupResources = () => {
      if (gl) {
        if (positionBuffer) gl.deleteBuffer(positionBuffer);
        if (program) gl.deleteProgram(program);
        if (vertexShader) gl.deleteShader(vertexShader);
        if (fragmentShader) gl.deleteShader(fragmentShader);
      }
      positionBuffer = null;
      program = null;
      vertexShader = null;
      fragmentShader = null;
    };

    const initGL = (): boolean => {
      cleanupResources();
      gl = (canvas.getContext('webgl', {
        alpha: false,
        antialias: false,
        powerPreference: 'low-power',
        preserveDrawingBuffer: false,
      }) || canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null;

      if (!gl) {
        setWebglStatus('fallback');
        return false;
      }

      vertexShader = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
      fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
      if (!vertexShader || !fragmentShader) {
        setWebglStatus('fallback');
        return false;
      }

      program = gl.createProgram();
      if (!program) {
        setWebglStatus('fallback');
        return false;
      }

      gl.attachShader(program, vertexShader);
      gl.attachShader(program, fragmentShader);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        setWebglStatus('fallback');
        return false;
      }

      positionBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
        gl.STATIC_DRAW
      );

      const posLoc = gl.getAttribLocation(program, 'a_position');
      gl.enableVertexAttribArray(posLoc);
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
      gl.useProgram(program);
      setWebglStatus('ready');
      return true;
    };

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      cancelAnimationFrame(rafId);
      setWebglStatus('lost');
    };

    const handleContextRestored = () => {
      if (disposed) return;
      if (initGL()) {
        lastRender = 0;
        rafId = requestAnimationFrame(render);
      }
    };

    canvas.addEventListener('webglcontextlost', handleContextLost, false);
    canvas.addEventListener('webglcontextrestored', handleContextRestored, false);

    if (!initGL()) {
      return () => {
        disposed = true;
        canvas.removeEventListener('webglcontextlost', handleContextLost);
        canvas.removeEventListener('webglcontextrestored', handleContextRestored);
        cleanupResources();
      };
    }

    const startTime = performance.now();
    let lastRender = 0;
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const render = (now: number) => {
      if (disposed || !gl || !program) return;

      const isMobile = window.innerWidth < 640;
      // Throttle frame rate on mobile or reduced-motion for smooth battery-friendly rendering
      const minInterval = reducedMotion ? 120 : isMobile ? 33 : 16;
      if (now - lastRender < minInterval) {
        rafId = requestAnimationFrame(render);
        return;
      }
      lastRender = now;

      // Cap device pixel ratio dpr={[1, 2]} (tighter on mobile low intensity)
      const rawDpr = window.devicePixelRatio || 1;
      const dprCap =
        isMobile && propsRef.current.shaderIntensity === 'low' ? 1.25 : 2;
      const dpr = Math.min(Math.max(rawDpr, 1), dprCap);
      const displayWidth = Math.max(1, Math.floor(canvas.clientWidth * dpr));
      const displayHeight = Math.max(1, Math.floor(canvas.clientHeight * dpr));

      if (canvas.width !== displayWidth || canvas.height !== displayHeight) {
        canvas.width = displayWidth;
        canvas.height = displayHeight;
        gl.viewport(0, 0, displayWidth, displayHeight);
      }

      const elapsed = (now - startTime) * 0.001;
      const {
        cameraPreset: preset,
        shaderIntensity: intensity,
        agentState: state,
        isDesignMode: design,
      } = propsRef.current;

      if (preset === 'orbit' && !orbitRef.current.dragging && !reducedMotion) {
        orbitRef.current.yaw += isMobile ? 0.006 : 0.0045;
      }

      const energy =
        state === 'thinking'
          ? 0.9
          : state === 'tool_call'
            ? 1.15
            : state === 'rendering'
              ? 1.4
              : state === 'error'
                ? 0.25
                : 0.4;

      gl.uniform2f(gl.getUniformLocation(program, 'u_resolution'), displayWidth, displayHeight);
      gl.uniform1f(gl.getUniformLocation(program, 'u_time'), elapsed);
      gl.uniform1f(gl.getUniformLocation(program, 'u_yaw'), orbitRef.current.yaw);
      gl.uniform1f(gl.getUniformLocation(program, 'u_pitch'), orbitRef.current.pitch);
      gl.uniform1f(gl.getUniformLocation(program, 'u_zoom'), orbitRef.current.zoom);
      gl.uniform1f(gl.getUniformLocation(program, 'u_intensity'), INTENSITY_VALUE[intensity]);
      gl.uniform1f(gl.getUniformLocation(program, 'u_energy'), energy);
      gl.uniform1f(gl.getUniformLocation(program, 'u_design'), design ? 1.0 : 0.0);
      gl.uniform1f(gl.getUniformLocation(program, 'u_mobile'), isMobile ? 1.0 : 0.0);

      gl.drawArrays(gl.TRIANGLES, 0, 6);
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      canvas.removeEventListener('webglcontextrestored', handleContextRestored);
      cleanupResources();
    };
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (cameraPreset !== 'orbit') return;
    orbitRef.current.dragging = true;
    orbitRef.current.lastX = e.clientX;
    orbitRef.current.lastY = e.clientY;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!orbitRef.current.dragging) return;
    const dx = e.clientX - orbitRef.current.lastX;
    const dy = e.clientY - orbitRef.current.lastY;
    orbitRef.current.lastX = e.clientX;
    orbitRef.current.lastY = e.clientY;
    orbitRef.current.yaw += dx * 0.008;
    orbitRef.current.pitch = Math.max(-0.9, Math.min(0.9, orbitRef.current.pitch + dy * 0.006));
  };

  const handlePointerUp = () => {
    orbitRef.current.dragging = false;
  };

  if (webglStatus === 'fallback') {
    return (
      <div className="fixed inset-0 bg-slate-950 overflow-hidden" aria-label="2D Holographic Fallback">
        <div className="absolute -top-32 left-1/4 h-96 w-96 rounded-full bg-cyan-500/20 blur-3xl" />
        <div className="absolute -bottom-32 right-1/4 h-96 w-96 rounded-full bg-indigo-600/25 blur-3xl" />
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 h-[28rem] w-[28rem] rounded-full border border-cyan-400/25 bg-cyan-500/5 blur-sm" />
        <div className="holo-grid-floor absolute inset-x-0 bottom-0 h-[55vh] opacity-65" />
        <div className="fixed bottom-3 left-3 z-20 rounded-full border border-amber-400/35 bg-slate-950/80 px-3 py-1 text-[10px] font-medium text-amber-200 backdrop-blur-md">
          2D fallback active (WebGL unavailable)
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 overflow-hidden">
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className={`block h-full w-full ${
          cameraPreset === 'orbit' ? 'cursor-grab active:cursor-grabbing' : 'pointer-events-none'
        }`}
        aria-label="Persistent 3D Holographic WebGL Canvas"
      />
      {webglStatus === 'lost' && (
        <div className="fixed bottom-3 left-3 z-20 rounded-full border border-rose-400/40 bg-slate-950/85 px-3 py-1 text-[11px] font-medium text-rose-200 backdrop-blur-md">
          WebGL context lost — restoring...
        </div>
      )}
    </div>
  );
};

export const HolographicCanvas = React.memo(HolographicCanvasInner);
export default HolographicCanvas;
