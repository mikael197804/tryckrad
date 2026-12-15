import App from "../components/App";

/** Ingen ISR / Full Route Cache – undvik Vercel Runtime Cache. */
export const dynamic = "force-dynamic";
export const revalidate = 0;

export default function Page() {
  return <App />;
}
