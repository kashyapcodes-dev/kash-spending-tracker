import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-3 p-8">
      <h1 className="text-2xl font-bold">Not found</h1>
      <p className="text-muted-foreground">
        That page or budget does not exist, or you do not have access to it.
      </p>
      <Link href="/app" className="underline">
        Go to your budgets
      </Link>
    </main>
  );
}
