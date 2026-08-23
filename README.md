# tsgo auto-import repro: symlinked workspace package

Minimal reproduction for a bug in the TypeScript native preview (`tsgo` / `js/ts.experimental.useTsgo`) where auto-import stops suggesting a symbol for a sibling file, as soon as the containing package becomes reachable through a `node_modules` symlink from another package in the same pnpm workspace.

Upstream issue: [microsoft/TypeScript#63852](https://github.com/microsoft/TypeScript/issues/63852)

This repro simplifies the one already in that issue: theirs (Yarn) requires the dependency package to actually import something back from the current project (a "back-reference"). This one (pnpm) needs no cross-package import anywhere — just the `workspace:*` dependency declaration plus `pnpm install` is enough to create the symlink and trigger the bug.

## Setup

```sh
pnpm install
```

Open this folder in VS Code with the [TypeScript Native Preview](https://marketplace.visualstudio.com/items?itemName=TypeScriptTeam.native-preview) extension installed and `js/ts.experimental.useTsgo: true` (already set in `.vscode/settings.json`).

## Structure

- `packages/first` (`@test/first`) — has no dependencies of its own.
- `packages/second` (`@test/second`) — depends on `@test/first` via `"workspace:*"`. This makes pnpm create a real symlink at `packages/second/node_modules/@test/first` → `packages/first`.

`packages/first/src/anotherFirstClass.ts` references `FirstClass`, exported by the sibling file `firstClass.ts`, without importing it:

```ts
// import FirstClass from './firstClass';

class AnotherFirstClass {
  protected firstClass = new FirstClass();
}

export default AnotherFirstClass;
```

## Steps to reproduce

1. `pnpm install`
2. Open `packages/first/src/anotherFirstClass.ts`.
3. Place the cursor on `FirstClass` and trigger Quick Fix (Ctrl+.) or a completion.

## Expected

`FirstClass` is offered as an auto-import ("Add import from './firstClass'"), exactly as it would if `@test/second` didn't exist or didn't depend on `@test/first`.

## Actual

No suggestion is offered. The identifier is left as an unresolved-name error with no quick fix, and it does not appear in completions either.

## Confirmed properties of the bug

- **100% deterministic.** Verified over 5 consecutive "Restart TS Server" + retry cycles — fails every time. Not a timing/race condition.
- **Requires the physical symlink**, not just the `package.json` dependency declaration. Deleting `packages/second/node_modules/@test/first` while leaving the `dependencies` entry in `packages/second/package.json` makes the suggestion work again.
- **Purely directional.** Swapping the roles (`first` depends on `second` instead) moves the failure to whichever package is now the *target* of the inbound symlink, regardless of package name.
- **`node-linker=hoisted` has no effect.** pnpm always symlinks `workspace:*` dependencies directly, independent of the linker setting for regular npm dependencies.
- **Specific to `tsgo`.** Pointing classic TypeScript 5.9's `LanguageService` (`getCompletionsAtPosition` / `getCodeFixesAtPosition`) at this exact repro correctly returns `FirstClass` with a valid relative-import fix.

## Root cause

Traced in the `typescript-go` source (commit `89d5d5b`, now merged into [microsoft/TypeScript](https://github.com/microsoft/TypeScript)):

1. `internal/ls/autoimport/registry.go`, `buildProjectBucket`: correctly keeps `firstClass.ts` in the project's auto-import bucket despite the symlink — `hasSymlinkToNodeModules` has an explicit guard (`if projectRootPath.ContainsPath(filePath) { return false }`) meant to protect same-project files. So the export is found.
2. However, because `firstClass.ts` sits under a directory with its own `package.json`, the export gets tagged with `PackageName = "@test/first"`.
3. `internal/ls/autoimport/specifiers.go`, `GetModuleSpecifier`: for any export with a non-empty `PackageName`, it *only* tries to resolve a specifier through the package's resolved `main`/`exports` entrypoints (`v.registry.entrypoints[export.Path]`). `firstClass.ts` isn't itself an entrypoint (`index.ts` is), so this fails and the function returns `("", ResultKindNone)` — **it never falls through to the relative-specifier computation a few lines below**, which would otherwise succeed trivially.
4. `internal/ls/autoimport/fix.go`, `GetFixes`: treats an empty module specifier as "no fix," so the already-found export is silently dropped.

In short: once a file's package is reachable via *any* inbound workspace symlink, `GetModuleSpecifier` commits to package-style resolution with no relative-import fallback — even for a sibling file in the very same directory.

## Environment

- `typescript` / native preview: `7.0.2`
- TypeScript Native Preview extension: `0.20260708.2`
- VS Code: `1.134.0`
- OS: Ubuntu 24.04.4 LTS
- pnpm: `11.23.0`
