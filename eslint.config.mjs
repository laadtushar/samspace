import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";

export default defineConfig([
  ...nextVitals,
  {
    /*
      New with eslint-plugin-react-hooks 7, and they flag effects that were
      already in the app and behave correctly. Reported, not blocking, so the
      framework upgrade does not also rewrite the intake form and dashboard.
      Turn each back to "error" as its call sites are moved off the pattern.
    */
    rules: {
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/refs": "warn",
      "react-hooks/purity": "warn",
    },
  },
  globalIgnores([".next/**", "next-env.d.ts"]),
]);
