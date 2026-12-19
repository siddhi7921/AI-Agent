import { Suspense, lazy, useCallback, useState } from 'react';
import ChatWindow from './components/ChatWindow';
import type {
  AgentExecState,
  CameraPreset,
  ShaderIntensity,
} from './components/HolographicCanvas';

const HolographicCanvas = lazy(() => import('./components/HolographicCanvas'));

function HologramLoadingHUD() {
  return (
    <div
      className="fixed inset-0 flex items-center justify-center bg-slate-950"
      role="status"
      aria-live="polite"
    >
      <div className="flex items-center gap-3 rounded-2xl border border-cyan-400/25 bg-slate-900/80 px-5 py-3 backdrop-blur-xl shadow-[0_0_40px_rgba(6,182,212,0.18)]">
        <span className="h-2.5 w-2.5 rounded-full bg-cyan-400 animate-ping" />
        <span className="text-xs font-semibold uppercase tracking-widest text-cyan-200">
          Initializing 3D Holographic Core...
        </span>
      </div>
    </div>
  );
}

function App() {
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('front');
  const [resetCounter, setResetCounter] = useState(0);
  const [shaderIntensity, setShaderIntensity] = useState<ShaderIntensity>('normal');
  const [agentState, setAgentState] = useState<AgentExecState>('ready');
  const [isDesignMode, setIsDesignMode] = useState(false);

  const handleResetView = useCallback(() => {
    setCameraPreset('front');
    setResetCounter((c) => c + 1);
  }, []);

  return (
    <main className="relative min-h-screen w-full overflow-hidden bg-slate-950 text-slate-100 p-2.5 sm:p-4 flex items-center justify-center">
      {/* Single Persistent WebGL Holographic Canvas wrapped in Suspense */}
      <Suspense fallback={<HologramLoadingHUD />}>
        <HolographicCanvas
          cameraPreset={cameraPreset}
          resetCounter={resetCounter}
          shaderIntensity={shaderIntensity}
          agentState={agentState}
          isDesignMode={isDesignMode}
        />
      </Suspense>

      {/* Non-blocking translucent glassmorphism HUD */}
      <div className="relative z-10 w-full pointer-events-none">
        <div className="pointer-events-auto">
          <ChatWindow
            cameraPreset={cameraPreset}
            onCameraPresetChange={setCameraPreset}
            onResetView={handleResetView}
            shaderIntensity={shaderIntensity}
            onShaderIntensityChange={setShaderIntensity}
            agentState={agentState}
            onAgentStateChange={setAgentState}
            onDesignModeChange={setIsDesignMode}
          />
        </div>
      </div>
    </main>
  );
}

export default App;
