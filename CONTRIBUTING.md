# Contributing

When contributing to this repository, please first discuss the change you wish
to make via issue, pull request, or any other method with the owners of this
repository before making a change.

Please follow the [code of conduct][code-of-conduct] in all your interactions with the project.

## Code Contribution Policy

This policy helps us maintain the reliability, security, and trustworthiness that production applications depend on. Thank you for understanding and for contributing thoughtfully to MongoDB.

### Overview

- Code contributions require consistent human engagement until the code has been merged.
- A pull request (PR) must establish the problem before describing the solution. Clearly state what is going wrong, for whom, and why it matters now. Maintainers may decline to review code until the problem is justified.
- PRs should abide by the [pull request template][pr-template].
- You are expected to understand the motivations, design, and complete implementation of your contributions well enough to be able to explain them in your own words.
- Maintainers can close a pull request for any reason, but we've listed some common ones below.

### Why

At MongoDB, we believe in maintaining a strong community through emphasis on technical and social standards of engagement within our codebase.

External contributions are expected to be submitted, reviewed, and understood by actively engaged human contributors able to explain their changes.

This policy is intended to uphold a continued understanding of our software to guide development.

### Contribution Standard: Authorship and Understanding

The guiding principle is understanding and consistent human engagement. Use whatever helps you do good work, but make sure you are present.

- Your pull request should explain the problem in plain, literal language and justify why it's worth fixing now.
  - For example:
    - You are a user of this library, and your change fixes a security, correctness, availability, or performance problem you encountered and believe has broader benefit than just yourself.
    - You are a downstream library maintainer and this fixes a problem for your users.
    - Your change addresses an existing Jira or Issue ticket and cites why this ticket is important to you, the contributor.
  - Reference how you came across this issue. Common examples include: a broken recent update, unexpected outcome in a library feature, or a failing workaround.
  - Describe the anticipated end user impact and outline any considered risks to the existing use cases to help maintainers reason about the change.
  - If your pull request text is translated to English, you can provide the original language version alongside the translated text.
  - Disclose if an LLM was meaningfully used.
- Your pull requests should be scoped to solve one problem.
  - Common examples include:
    - Add/remove a function
    - Improve performance or readability for a series of method calls
  - Pull request descriptions must state succinctly what problem the PR solves.
  - Abide by the [pull request template][pr-template].
  - Please link a GitHub issue or [Jira ticket][node-jira] when one exists.
    - We encourage you to file a Jira or GitHub issue ticket prior to making a complex PR as that can improve pull request review time and quality.
  - Back optimizations with numbers and tests that a maintainer can reproduce on their own, without an LLM.
- You must actively demonstrate a deep understanding of the implementation in your interactions with the maintainers. Keep the following in mind:
  - You must iterate and productively engage in the pull request process.
  - An LLM review does not substitute for self-review. You are expected to review your own code before posting and after each change.
  - You should be able to explain how this problem impacts you.
  - Expect maintainers to ask questions in the pull request. Do not respond with LLM generated text when asked a question.
  - Justify design decisions and note any rejected alternatives.

Maintainers could decline review for these reasons or similar:

- They are not satisfied that the author can speak to the change. Showing that understanding is the author's responsibility.
- The change does not address a clear, defined problem that is demonstrated by the author's own real use case.
- If the change results in a large pull request without prior consultation with maintainers of the repository.
- Lack of human engagement during review.

## Developer Startup Guide

This section will walk you through how to get started working with the code.
### Runtime

We recommend you install Node Version Manager for [UNIX systems][nvm-unix] or [Windows][nvm-windows].

All code changes must work on the minimum Node version specified in [package.json](./package.json) under the "engines" key.

### Get the Code

Begin by creating a fork of this repo and cloning the fork.  Then run `npm install` to install necessary dependencies.

### MongoDB Helpers

The following tools will help you manage MongoDB locally on your machine.
- For setting up a cluster to test against, we recommend using [mtools][mtools-install].
- For managing installed versions of MongoDB, we recommend using [m](https://github.com/aheckmann/m).

### Visual Studio Code Setup

One option to get up and running quickly is to use a preconfigured VS Code [workspace][workspace-file].  Save the the workspace file in a directory separate from the directory where you cloned this repo.  Open the workspace file in VS Code, and update `folders.path` to point to your local `driver` directory.

Alternatively, if you just want to get formatting and linting working automatically without using the workspace file, add these settings to your VS Code code workspace:

```jsonc
"settings":{
  "editor.codeActionsOnSave": {
    "source.fixAll.eslint": true
  },
  "[javascript]": {
    "editor.defaultFormatter": "dbaeumer.vscode-eslint"
  },
  "[typescript]": {
    "editor.defaultFormatter": "dbaeumer.vscode-eslint",
  }
}
```

We recommended these VS Code extensions:
  - [eslint](https://marketplace.visualstudio.com/items?itemName=dbaeumer.vscode-eslint)
  - [test-explorer](https://marketplace.visualstudio.com/items?itemName=hbenl.vscode-test-explorer)
  - [mocha-test-adapter](https://marketplace.visualstudio.com/items?itemName=hbenl.vscode-mocha-test-adapter)
  - [coverage-gutters](https://marketplace.visualstudio.com/items?itemName=ryanluker.vscode-coverage-gutters)
  - [pull-request-github](https://marketplace.visualstudio.com/items?itemName=github.vscode-pull-request-github)
  - [mongodb](https://marketplace.visualstudio.com/items?itemName=mongodb.mongodb-vscode)
  - [gitlens](https://marketplace.visualstudio.com/items?itemName=eamodio.gitlens)



### Automated Tests

This repo contains a suite of automated tests.  See the [Testing README](/test/readme.md) for more details.


### Commit messages

Please follow the [Conventional Commits specification][conventional-commit-style].
The format should look something like the following (note the blank lines):

```txt
<type>(<scope>): <subject>

<body>
```

If there is a relevant [NODE Jira ticket][node-jira], reference the ticket number in the scope portion of the commit.

Note that a BREAKING CHANGE commit should include an exclamation mark after the scope, for example:

```text
feat(NODE-xxxx)!: created new version api, removed support for old version
```

This helps the team automate [HISTORY.md](HISTORY.md) generation.
These are the commit types we make use of:

- **feat:** A new feature or deprecating (not removing) an existing feature
- **fix:** A bug fix
- **docs:** Documentation only changes
- **style:** Changes that do not affect the meaning of the code (e.g, formatting)
- **refactor:** A code change that neither fixes a bug nor adds a feature
- **perf:** A code change that improves performance
- **test:** Adds missing or corrects existing test(s)
- **chore:** Changes to the build process or auxiliary tools and libraries such as documentation generation

## Conventions Guide

Below are some conventions that aren't enforced by any of our tooling but we nonetheless do our best to adhere to:

- **Disallow `export default` syntax**
  - For our use case, it is best if all imports / exports remain named.
- **As of 4.0 all code in src is in Typescript**
  - Typescript provides a nice developer experience.
    As a product of using TS, we should be using ES6 syntax features whenever possible.
- **Errors**
  - Error messages should be sentence case and have no periods at the end.
  - Use driver-specific error types where possible (not just `Error`, but classes that extend `MongoError`, e.g. `MongoNetworkError`).

## Pull Request Process

1. Update the README.md or similar documentation with details of changes you
   wish to make, if applicable.
1. Add any appropriate tests.
1. Make your code or other changes.
1. Please adhere to the guidelines in [How to write the perfect pull request][github-perfect-pr], thanks!
1. Please perform a self-review using the reviewer guidelines below prior to taking the PR out of draft state.

### Reviewer Guidelines

Reviewers should use the following questions to evaluate the implementation for correctness/completeness and ensure all housekeeping items have been addressed prior to merging the code.

- Correctness/completeness
  1. Do you fully understand the implementation? (Would you be comfortable explaining how this code works to someone else?)
  1. Does the code meet the acceptance criteria?
     - If there is an associated spec, does the code match the spec?
  1. Is the intention of the code captured in relevant tests?
     - Does the description of each test accurately represent the assertions?
     - For any test explicitly called out on the ticket as desirable to implement, was it implemented?
     - If there are prose spec tests, were they implemented?
     - If there are associated automated spec tests, were they all pulled in and are they all running and correctly interpreting the spec inputs?
       - Are any runner changes needed to process new input types?
  1. Could these changes impact any adjacent functionality?
  1. Are there any errors that might not be correctly caught or propagated?
  1. Is there anything that could impact performance?
  1. Are there any race conditions in the functional code or tests?
  1. Can you think of a better way to implement any of the functional code or tests? "Better" means any combination of:
     - more performant
     - better organized / easier to understand / clearer separation of concerns
     - easier to maintain (easier to change, harder to accidentally break)
- Housekeeping
  1. Does the title and description of the PR reference the correct Jira ticket and does it use the correct conventional commit type (e.g., fix, feat, test, breaking change etc)?
     - If the change is breaking, ensure there is an exclamation mark after the scope (e.g., "fix(NODE-xxx)!: \<description\>" )
  1. If there are new TODOs, has a related Jira ticket been created?
  1. Are symbols correctly marked as internal or public?
  1. Do the Typescript types match expected runtime usage? Are there tests for new or updated types?
  1. Should any documentation be updated?
     - Has the relevant internal documentation been updated as part of the PR?
     - Have the external documentation requirements been captured in Jira?

[conventional-commit-style]: https://www.conventionalcommits.org/en/v1.0.0/
[code-of-conduct]: CODE_OF_CONDUCT.md
[github-perfect-pr]: https://blog.github.com/2015-01-21-how-to-write-the-perfect-pull-request/
[mdb-core-values]: https://www.mongodb.com/company/
[mtools-install]: https://rueckstiess.github.io/mtools/
[nvm-windows]: https://github.com/coreybutler/nvm-windows#installation--upgrades
[nvm-unix]: https://github.com/nvm-sh/nvm#install--update-script
[workspace-file]: https://gist.githubusercontent.com/nbbeeken/d831a3801b4c463648c077b27da5057b/raw/8e986843e5e28019f7c0cebe5c6fa72407bf8afb/node-mongodb-native.code-workspace
[node-jira]: https://jira.mongodb.org/browse/NODE
[pr-template]: .github/pull_request_template.md
