# The Wilds: First Light coverage

Run from the repository root with Node.js 24:

```sh
npm ci
npm ci --prefix .github/test-fixtures/wilds-coverage --ignore-scripts
npx --prefix .github/test-fixtures/wilds-coverage --no-install playwright install chromium --only-shell
npm run --prefix .github/test-fixtures/wilds-coverage coverage
```

The harness uses an ephemeral localhost server and real headless Chromium with software WebGL. It instruments authored `game.ts` before bundling so generated JavaScript and third-party code aren't counted. In-memory helpers position the player, check collision boundaries, and arrange combat fixtures. Input, quest progression, damage, recovery, and touch controls run through the game's handlers. First render uses WebGL; the test then skips expensive software redraws so gameplay checks are not gated by the host GPU. Separate browser contexts exercise missing audio, a missing 2D minimap context, and missing WebGL. The tests do not automate a complete traversal or validate hardware rendering.

The report is local and informational; it is not run by GitHub Actions and does not change CI or deployment. To save the raw Istanbul report, set `COVERAGE_OUTPUT` to a writable JSON path outside the checkout.
