/**
 * Where a person gets the Linux app, from the project's address (`data-source`): the install page of the package source on GitHub Pages
 * (`https://github.com/<owner>/<repository>` is served at `https://<owner>.github.io/<repository>/`), else the latest release's page, else
 * nothing. One place, so the setup guide, the welcome page and Settings all point to the same address.
 */
export function linuxAppPage(source: string): string {
  if (source === '') return '';
  const found = /^https:\/\/github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)\/?$/.exec(source);
  return found === null ? `${source}/releases/latest` : `https://${found[1]!.toLowerCase()}.github.io/${found[2]!}/`;
}
