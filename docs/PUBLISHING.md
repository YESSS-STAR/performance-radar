# Publishing Performance Radar

The manifest uses the provisional publisher ID `yesss-star`. Confirm ownership before registry publication or update the manifest with the registered ID.

## GitHub Releases

Update the manifest version, lockfile, changelog and `docs/RELEASE.md`. Commit and push the change, then push a matching version tag such as `v1.0.0`. The **Verify** workflow tests the extension and uses the official `vsce` CLI to attach a universal VSIX and SHA-256 checksum to the release.

## Visual Studio Marketplace

1. Create or verify the publisher in the [Marketplace management portal](https://marketplace.visualstudio.com/manage).
2. Create an Azure DevOps token with the scope in the [official publishing guide](https://code.visualstudio.com/api/working-with-extensions/publishing-extension).
3. Update `publisher` in the manifest if needed. Run `npm ci` and `npx --yes @vscode/vsce@3.6.2 package`.
4. Sign in with `npx --yes @vscode/vsce@3.6.2 login yesss-star`.
5. Run `npx --yes @vscode/vsce@3.6.2 publish --packagePath performance-radar-1.0.0.vsix`.

## Open VSX

1. Sign in to [Open VSX](https://open-vsx.org/), accept the Publisher Agreement and create an access token.
2. Follow the [namespace and publication guide](https://github.com/eclipse-openvsx/openvsx/wiki/Publishing-Extensions). Use a namespace matching `publisher` in the extension manifest.
3. Set `OVSX_PAT` securely and run `npx --yes ovsx create-namespace yesss-star` if the namespace is new, then `npx --yes ovsx publish performance-radar-1.0.0.vsix`.
4. Verify the public listing and install from VSCodium.
