import ChatWindow from './components/ChatWindow';

function App() {
  return (
    <main className="relative min-h-screen w-full overflow-hidden bg-slate-950 text-slate-100 p-3 sm:p-5 flex items-center justify-center">
      {/* Ambient 3D Holographic Backdrop */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        <div className="absolute -top-32 left-1/4 h-96 w-96 rounded-full bg-cyan-500/15 blur-3xl" />
        <div className="absolute -bottom-32 right-1/4 h-96 w-96 rounded-full bg-indigo-600/20 blur-3xl" />
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 h-[30rem] w-[30rem] rounded-full bg-fuchsia-500/10 blur-3xl" />
        <div className="holo-grid-floor absolute inset-x-0 bottom-0 h-[55vh] opacity-65" />
      </div>

      <div className="relative z-10 w-full">
        <ChatWindow />
      </div>
    </main>
  );
}

export default App;
