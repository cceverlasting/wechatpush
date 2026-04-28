export default function Home() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-zinc-50 px-6 py-20 text-zinc-900">
      <div className="w-full max-w-2xl rounded-3xl border border-zinc-200 bg-white p-10 shadow-sm">
        <p className="text-sm font-medium uppercase tracking-[0.24em] text-zinc-500">Feishu AI Reader</p>
        <h1 className="mt-4 text-4xl font-semibold tracking-tight">Webhook service is ready for development.</h1>
        <p className="mt-4 text-base leading-7 text-zinc-600">
          This project exposes <code>/api/health</code> and <code>/api/feishu/events</code> as the first
          implementation slice. The rest of the reader pipeline will hang off the Feishu event flow.
        </p>
      </div>
    </main>
  );
}
