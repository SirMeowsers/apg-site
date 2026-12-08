# Arturo’s Performance Garage

Private source repository for APG’s public site, customer Garage, shop tools, and Windows front-desk companion. The source snapshot came from APG commit `00e3e1d9da1f8a126dc4dcab9c3f74e492fbec49`. The local build produces a Worker bundle and needs no hosting account or production credentials.

## Set up, build, and test

Install Git, Node.js 24, and Python 3.12. Confirm that `python` is on PATH on Windows and `python3` is on PATH on macOS or Linux. The build and tests use the Python standard library and two vendored JavaScript libraries, so no package install is needed.

```sh
git clone https://github.com/LKTW/apg-site.git
cd apg-site
node --version
python --version
node backend/build-release.mjs
node --check dist/server/index.js
node --test "backend/tests/*.test.mjs"
python -B -m unittest discover -s backend/machine -p "test_*.py"
```

On macOS or Linux, use `python3` for the two `python` commands. The Node tests use local SQLite, mock object storage and service responses, and a loopback server for the Python round trip. The Python suite uses mock cloud responses and temporary local profiles. Both suites use synthetic records.

The build reads the public templates from `backend/src/public/` and writes `dist/server/index.js`. The canonical Drizzle migrations and metadata live in `drizzle/`. For schema work, install the locked Drizzle tools with `npm --prefix backend/migration-tool ci --ignore-scripts --no-audit --no-fund` (use `npm.cmd` on Windows if PowerShell blocks the npm script). Several existing SQL migrations were written by hand. Review generated SQL against all numbered migrations before committing new schema changes.

## Safe local configuration

[`backend/fixtures/worker-env.example.json`](backend/fixtures/worker-env.example.json) has empty role lists and no owner bootstrap or model import credentials. Pass its values as the Worker's `env` argument for read-only smoke tests. Tests that write records bind a local SQLite adapter as `DB` and fixture object storage as `BUCKET`. The test suites include examples under `backend/tests/`.

```sh
node --input-type=module -e "import w from './dist/server/index.js'; import env from './backend/fixtures/worker-env.example.json' with { type: 'json' }; const response = await w.fetch(new Request('https://apg.example.invalid/'), env); console.log('APG home', response.status); if (response.status !== 200) process.exitCode = 1;"
```

The development front desk uses `http://127.0.0.1:8879` and a separate local profile. Set `APG_CLOUD_ORIGIN` to the origin of an isolated test service if you need to pair the companion. For example, in a Windows PowerShell session use `$env:APG_CLOUD_ORIGIN = 'http://127.0.0.1:8787'`. The development shortcuts use their launch environment, so set the variable in your Windows user environment if the shortcuts need to retain the test endpoint between sessions. The default origin is `https://apg.example.invalid`. The automated suites need no installer or pairing step.

See [Asset provenance and local fixtures](ASSETS.md) for included artwork and steps for using separately authorized media. See [Implementation](backend/IMPLEMENTATION.md) for source entry points.

## Branch and pull request workflow

1. Start from the latest `main` with `git switch main` and `git pull --ff-only`.
2. Create a topic branch with `git switch -c your-name/short-description`.
3. Make the change and run the build and both test suites. Review `git diff --cached` before committing.
4. Push with `git push -u origin HEAD` and open a pull request against `main`. Include the test results and any schema or asset changes, then request APG team review.

The GitHub repository is for source collaboration. It has no deployment workflow or hosting metadata.
