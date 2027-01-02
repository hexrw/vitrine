# Run one test file on Linux

Some faults show on Linux only: a slow reader that is cut off ([architecture.md](../architecture.md#slow-lines)), another `lsof`, `/proc`. CI runs Linux; this runs one file there from a Mac, in a container of the Bun that `package.json` pins, with no network and on a copy of the tree, so nothing of yours is reached or changed.

Heavy, as the test itself is: take the slot first (`vitrine slot acquire`), one file at a time. Docker has to run.

```sh
image="oven/bun:$(scripts/pinned-bun --version)-slim"
docker pull "$image"                                    # once for each Bun; the only step with a network
docker run -d --rm --name vitrine-linux --network none -e VITRINE_COMPUTER_WORD=Mac -w /work "$image" sleep 3600

# A copy of the files git knows or would add, and the packages (about 750 MB), a link followed.
{ git ls-files -co --exclude-standard -- . ':!web' ':!site' ':!desktop' ':!ios'; echo node_modules; } |
  COPYFILE_DISABLE=1 tar --no-xattrs -chf - -T - | docker exec -i vitrine-linux tar -xf - -C /work

docker exec vitrine-linux bun test tests/slow-reader.test.ts
```

After a change, send the changed files only, and run again:

```sh
COPYFILE_DISABLE=1 tar --no-xattrs -cf - src/server/serve.ts tests/slow-reader.test.ts | docker exec -i vitrine-linux tar -xf - -C /work
```

Done: `docker rm -f vitrine-linux`, `docker rmi "$image"` when you want its space back, then `vitrine slot release`. The container ends by itself after an hour.

- **Red first.** To see that the run judges anything, take the fix out of the copy once. For the slow reader: `docker exec vitrine-linux sed -i '/idleTimeout: FILE_QUIET_S/d' src/server/serve.ts`. The stored file and its range then come to about 2.6 MB of theirs, and the tests say `complete: false`. Send `serve.ts` again afterwards.
- **What it does not have:** git, ffmpeg, `lsof`, Chromium, `web/`. A test that needs one is for CI. The packages are the Mac's: one with a program of its own for each system does not start, one in plain JavaScript or WebAssembly does.
- **The kernel** is that of Docker's virtual machine, on a Mac with Apple silicon an arm64 one. CI's is x64: its run has the last word.
