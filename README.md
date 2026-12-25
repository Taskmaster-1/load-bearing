# Load Bearing

A codebase drawn as a city. Every tower is a file. Take one away, and every file that needs it falls too.

![Towers glowing orange as they collapse across a city at night, with the number 582](docs/collapse.png)

In [opencode](https://github.com/anomalyco/opencode), `packages/schema/src/project-id.ts` is 10 lines long. Without it, 1,021 other files cannot load. That is 26.5% of the 3,849 source files.

## Try your own project

Paste the link to any public JavaScript or TypeScript repo. Your browser reads it straight from GitHub, and the code is not sent anywhere else. `?repo=owner/name` in the address does the same, so you can share your city.

GitHub lets each visitor look up about 30 repos an hour, and a city holds up to 7,000 files.

Click any tower to see what rests on it, then knock it out. **Save video** films the collapse.

## What counts

A file falls if it imports the missing file, or imports something that does, however long the chain.

- Only imports that are still there after compiling count, so type-only imports are left out.
- Tests, examples, and imports that load on demand are left out too.
- The map is a snapshot of opencode at commit `aaf44752`, from 25 December 2026.

A central file is not a badly written file. Small shared definitions are supposed to be used everywhere.

## Run it

```sh
npm install
npm run dev
```

You need Node 24. The compiled physics is included, so you don't need Blood unless you change it.

For a private repo, map a clone on your own computer, then open the page from `npm run dev`:

```sh
npm run map -- ../some-clone owner/name public/opencode.json
```

## How it works

| Where | What |
|---|---|
| [`engine/`](engine/) | The spread and the physics, written in [Blood](https://github.com/anomalyco/blood) and compiled to a 12 KB WebAssembly file |
| [`src/map.ts`](src/map.ts) | Reads a repo and works out which files need which. The page and `npm run map` share it |
| [`src/github.ts`](src/github.ts) | Fetches a public repo from GitHub |
| [`src/layout.ts`](src/layout.ts) | Turns packages into districts, folders into blocks and files into towers |
| [`src/stage.ts`](src/stage.ts) | Draws it with three.js, straight from the physics engine's memory |

The city is about 82,000 loose pieces. Rubble piles up, slides down its own heaps and bounces off towers that are still standing.

To rebuild the physics, install [Blood 0.0.22](https://github.com/anomalyco/blood#get-started) and a `wasm-ld`, then run `npm run engine`. Blood is pre-alpha, so newer versions may not compile this code.

This is a fan project. It is not made by or connected to the opencode team.

## License

MIT
