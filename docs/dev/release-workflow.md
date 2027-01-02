# A proposal: the archives of a version, built by a workflow

**Nothing here runs.** The archives are made by hand with `scripts/release` ([releasing.md](../releasing.md#a-release)). This page holds a workflow that could make them when a tag is pushed. It would publish under the repository's name, so whether it goes into `.github/workflows/` is the repository owner's decision.

It can build all four archives on one macOS machine, because Bun builds for the other systems from there and only a Mac can sign a macOS program. A second job starts the Linux program for x64, which the Mac cannot. Both archives for Linux could also come from a Linux machine (`scripts/release --only linux-arm64,linux-x64`), as CI already builds and tests the program there ([ci.md](ci.md)).

It ends with a draft, which nobody but the repository's writers sees: a person looks at it and publishes it.

```yaml
name: Release archives
on:
  push:
    tags: ['v*.*.*']

permissions:
  contents: read

jobs:
  archives:
    runs-on: macos-15
    timeout-minutes: 40
    steps:
      - uses: actions/checkout@v4
      - name: Pinned Bun
        id: bun
        run: echo "version=$(jq -er '.devDependencies.bun' package.json)" >> "$GITHUB_OUTPUT"
      - uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6 # v2
        with:
          bun-version: ${{ steps.bun.outputs.version }}
      - run: bun install --frozen-lockfile && (cd web && bun install --frozen-lockfile)
      - name: The tag is the version of package.json
        run: scripts/release "${GITHUB_REF_NAME#v}"
      - uses: actions/upload-artifact@v4
        with:
          name: release
          path: dist/release/*/
          if-no-files-found: error

  linux-starts:
    needs: archives
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/download-artifact@v4
        with: { name: release, path: release }
      - name: The checksums fit, and the program for this machine starts
        run: |
          cd release/*/
          sha256sum --check SHA256SUMS
          tar -xzf vitrine-*-linux-x64.tar.gz
          vitrine-*/dist/vitrine --version

  draft:
    needs: [archives, linux-starts]
    runs-on: ubuntu-latest
    timeout-minutes: 10
    permissions:
      contents: write # the draft; this job runs nothing of the repository
    steps:
      - uses: actions/download-artifact@v4
        with: { name: release, path: release }
      - name: A draft, for a person to publish
        env:
          GH_TOKEN: ${{ github.token }}
        run: |
          cd release/*/
          gh release create "$GITHUB_REF_NAME" --repo "$GITHUB_REPOSITORY" --verify-tag --draft \
            --title "Vitrine ${GITHUB_REF_NAME#v}" --notes-file notes.md SHA256SUMS vitrine-*.tar.gz
```

Before it is used:

- Pin `actions/checkout`, `upload-artifact` and `download-artifact` to a commit, as `setup-bun` is: this job's result is what people run.
- Only the last job may write, and it runs no code of the repository or its packages.
- `scripts/release` refuses a checkout with changes, so nothing may write into it before that step.
- The file names of an artifact keep no mode; the archives inside keep theirs.
- GitHub can attest where a file was built (`actions/attest-build-provenance`, checked with `gh attestation verify`). That says who made an archive, which the checksum does not.
