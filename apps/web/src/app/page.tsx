import { Button } from "@/components/ui/button";

const REPO_URL = "https://github.com/kashyapcodes-dev/kash-spending-tracker";

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col items-start justify-center gap-4 p-8">
      <h1 className="text-3xl font-bold">Kash</h1>
      <p className="text-muted-foreground">
        Open-source, self-hostable budgeting.
      </p>
      <Button asChild>
        <a href={REPO_URL} target="_blank" rel="noopener noreferrer">
          View the source
        </a>
      </Button>
    </main>
  );
}
