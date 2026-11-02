[![Build Status](https://therealsujitk-vercel-badge.vercel.app/?app=passket)](https://passket.vercel.app)
[![License](https://img.shields.io/github/license/Rahuletto/passket)](https://github.com/Rahuletto/passket)

## How to contribute to Passket

#### **Did you find a bug?**

* **Do not open up a GitHub issue if the bug is a security vulnerability
  in Passket**

* **Ensure the bug was not already reported** by searching on GitHub under [Issues](https://github.com/Rahuletto/passket/issues).

* If you're unable to find an open issue addressing the problem, [open a new one](https://github.com/Rahuletto/passket/issues/new). Be sure to include a **title and clear description**, as much relevant information as possible, and a **code sample** or an **executable test case** demonstrating the expected behavior that is not occurring.

* If possible, use the relevant bug report templates to create the issue. Simply copy the content of the appropriate template, make the necessary changes to demonstrate the issue, and **paste the content into the issue description**:

#### **Did you write a patch that fixes a bug?**

* Open a new GitHub pull request with the patch.

* Ensure the PR description clearly describes the problem and solution. Include the relevant issue number if applicable.

#### **Did you fix whitespace, format code, or make a purely cosmetic patch?**

Changes that are cosmetic in nature and do not add anything substantial to the stability, functionality, or testability of Rails will generally not be accepted

#### **Do you intend to add a new feature or change an existing one?**

* Do not open an issue on GitHub until you have collected positive feedback about the change. GitHub issues are primarily intended for bug reports and fixes.

* We generally reject changes to Active Support core extensions.

#### **Linting and formatting**

Run the fast Oxc-based linters locally before opening a pull request:

```sh
npm run lint          # oxlint
npm run lint:fix      # oxlint --fix
npm run format        # oxfmt
npm run format:check  # oxfmt --check
```

`npm run format` formats the whole working tree, so run it only on files you changed (for example `npx oxfmt pages/index.tsx`). The legacy `next lint` command is still available as `npm run lint:next`. The existing ESLint and Prettier config files are kept for editor/tooling compatibility; `.oxlintrc.json` and `.oxfmtrc.json` are the source of truth for the commands above.

#### **Do you have questions about the source code?**

* Ask any question about how to use Passket? Contact us via email or github
  
Thanks! :heart: :heart: :heart:

Passket Team
