# MongoDB Node Driver Test Automation

This repo contains a test automation suite with a variety of tests. In this readme, you'll learn
about the types of tests and how to run them.

## Table of Contents

- [MongoDB Node Driver Test Automation](#mongodb-node-driver-test-automation)
  - [Table of Contents](#table-of-contents)
  - [About the Tests](#about-the-tests)
    - [Spec Tests](#spec-tests)
  - [Running the Tests Locally](#running-the-tests-locally)
    - [Prerequisites](#prerequisites)
    - [Starting a Server and Running the Tests](#starting-a-server-and-running-the-tests)
    - [Testing With Authorization-Enabled](#testing-with-authorization-enabled)
    - [Testing Different MongoDB Topologies](#testing-different-mongodb-topologies)
    - [Running Individual Tests](#running-individual-tests)
  - [Running the Tests in Evergreen](#running-the-tests-in-evergreen)
    - [Manually Kicking Off Evergreen Builds](#manually-kicking-off-evergreen-builds)
      - [Evergreen UI](#evergreen-ui)
      - [Evergreen CLI](#evergreen-cli)
        - [Setup](#setup)
        - [Running the Build](#running-the-build)
  - [Using a Pre-Release Version of a Dependent Library](#using-a-pre-release-version-of-a-dependent-library)
    - [BSON Compatibility Variant](#bson-compatibility-variant)
  - [Manually Testing the Driver](#manually-testing-the-driver)
  - [Writing Tests](#writing-tests)
    - [Framework](#framework)
    - [Skipping Tests](#skipping-tests)
  - [Running Benchmarks](#running-benchmarks)
    - [Configuration](#configuration)
  - [Secrets](#secrets)
    - [CSFLE](#csfle)
    - [AWS Profile](#aws-profile)
  - [Testing with Special Environments](#testing-with-special-environments)
    - [Load Balanced](#load-balanced)
    - [Client-Side Field-Level Encryption (CSFLE)](#client-side-field-level-encryption-csfle)
    - [Deployed KMS Tests](#deployed-kms-tests)
      - [Azure KMS](#azure-kms)
      - [GCP KMS](#gcp-kms)
    - [Deployed Atlas Tests](#deployed-atlas-tests)
      - [Launching an Atlas Cluster](#launching-an-atlas-cluster)
      - [Search Indexes](#search-indexes)
      - [Deployed Lambda Tests](#deployed-lambda-tests)
    - [Kerberos Tests](#kerberos-tests)
    - [AWS Authentication tests](#aws-authentication-tests)
      - [Running AWS tests](#running-aws-tests)
    - [Container Tests](#container-tests)
    - [Disaggregated Storage (DSC)](#disaggregated-storage-dsc)
    - [Node-less Runtime Testing](#node-less-runtime-testing)
      - [Design](#design)
      - [Running tests in Node-less Runtime](#running-tests-in-node-less-runtime)
  - [GCP](#gcp)
  - [Azure](#azure)
  - [AWS](#aws)
    - [Running tests with TLS](#running-tests-with-tls)
    - [TODO Special Env Sections](#todo-special-env-sections)
  - [Testing driver changes with mongosh](#testing-driver-changes-with-mongosh)
    - [Point mongosh to the driver](#point-mongosh-to-the-driver)
    - [Run specific package tests](#run-specific-package-tests)

## About the Tests

All of our test automation is powered by the [Mocha test framework][mocha].

Some of the tests require a particular topology (e.g., standalone server, replica set, or sharded cluster). These tests
check the topology of the MongoDB server that is being used. If the topology does not match, the
tests will be skipped.

Below is a summary of the types of test automation in this repo.

| Type of Test                 | Test Location                              | About the Tests                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | How to Run Tests                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit                         | `/test/unit`                               | The unit tests test individual pieces of code, typically functions. These tests do **not** interact with a real database, so mocks are used instead. <br><br>The unit test directory mirrors the `/src` directory structure with test file names matching the source file names of the code they test.                                                                                                                                                                                          | `npm run check:unit`                                                                                                                                                                                                                                                                                                                                                                                                      |
| Integration                  | `/test/integration`                        | The integration tests test that a given feature or piece of a feature is working as expected. These tests do **not** use mocks; instead, they interact with a real database. <br><br> The integration test directory follows the `test/spec` directory structure representing the different functional areas of the driver. <br><br> **Note:** The `.gitkeep` files are intentionally left to ensure that this directory structure is preserved even as the actual test files are moved around. | `npm run check:test`                                                                                                                                                                                                                                                                                                                                                                                                      |
| Benchmark                    | `/test/benchmarks`                         | The benchmark tests report how long a designated set of tests take to run. They are used to measure performance.                                                                                                                                                                                                                                                                                                                                                                                | `npm run check:bench`                                                                                                                                                                                                                                                                                                                                                                                                     |
| Specialized Environment      | `/test/manual`                             | The specalized environment tests are functional tests that require specialized environment setups in Evergreen. <br><br>**Note**: "manual" in the directory path does not refer to tests that should be run manually. These tests are automated. These tests have a special Evergreen configuration and run in isolation from the other tests.                                                                                                                                                  | There is no single script for running all of the specialized environment tests. Instead, you can run the appropriate script based on the specialized environment you want to use: <br>- `npm run check:atlas` to test Atlas <br>- `npm run check:kerberos` to test Kerberos <br>- `npm run check:tls` to test TLS <br>- `npm run check:ldap` to test LDAP authorization |
| TypeScript Definition        | `/test/types`                              | The TypeScript definition tests verify the type definitions are correct.                                                                                                                                                                                                                                                                                                                                                                                                                        | `npm run check:tsd`                                                                                                                                                                                                                                                                                                                                                                                                       |
| GitHub Actions               | `/test/action`                             | Tests that run as GitHub Actions such as dependency checking.                                                                                                                                                                                                                                                                                                                                                                                                                                   | Currently, only `npm run check:dependencies` but could be expanded to more in the future.                                                                                                                                                                                                                                                                                                                                 |
| Code Examples                | `/test/integration/node-specific/examples` | Code examples that are also paired with tests that show they are working examples.                                                                                                                                                                                                                                                                                                                                                                                                              | Currently, `npm run check:lambda` to test the AWS Lambda example with default auth and `npm run check:lambda:aws` to test the AWS Lambda example with AWS auth.                                                                                                                                                                                                                                                           |
| Explicit Resource Management | `/test/explicit-resource-management`       | Tests that use explicit resource management with the driver's disposable resources.                                                                                                                                                                                                                                                                                                                                                                                                             | `bash .evergreen/run-resource-management-feature-integration.sh`                                                                                                                                                                                                                                                                                                                                                          |

### Spec Tests

All of the MongoDB drivers follow the same [specifications (specs)][driver-specs]. Each spec has tests associated with it. Some of the tests are prose (written, descriptive) tests, which must be implemented on a case-by-case basis by the developers on the driver teams. Other tests are written in a standardized form as YAML and converted to JSON, which can be read by the specialized spec test runners that are implemented in each driver.

The input test specifications are stored in `test/spec`.

The actual implementations of the spec tests can be unit tests or integration tests depending on the requirements, and they can be found in the corresponding test directory according to their type. Regardless of whether they are located in the `/unit` or `/integration` test directory, test files named `spec_name.spec.test` contain spec test implementations that use a standardized runner and `spec_name.prose.test` files contain prose test implementations.

## Running the Tests Locally

> [!NOTE]
> All scripts mentioned in the readme and in drivers-evergreen-tools expect to be run in bash.  These scripts will work fine in other shells so long as they're launched with the `bash` command.  The outputs of these scripts also expect the user to be running in a bash syntax-like shell; users using `fish` or shells with syntax for declaring environment variables that does not look like `export <name>=<value>` may find that they need to adapt the output of the tooling to work in their shell.

The easiest way to get started running the tests locally is to start a replica set and run all of the integration tests.

### Prerequisites

- **AWS profile** — Integration tests run against the nightly MongoDB server build (`MONGODB_VERSION='latest'` locally) as a canary. That build is downloaded from a private S3 bucket, so you need the AWS profile described in [AWS Profile](#aws-profile) configured before starting a server. Log in at the start of each session:

  ```sh
  export AWS_PROFILE="drivers-test-secrets-role-857654397073"
  aws sso login --sso-session drivers-test-secrets-session
  ```
- If you don’t have access to the role (e.g. external contributors), use MONGODB_VERSION='latest-stable' instead to pick up a version without needing credentials.

### Starting a Server and Running the Tests

Ensure the drivers tools submodule is cloned:

```sh
git submodule init
git submodule update
```

Set the `DRIVERS_TOOLS` environment variable:

```sh
export DRIVERS_TOOLS=<path to driver>/drivers-evergreen-tools
```

Start a replica set with the drivers-evergreen-tools [run-mongodb.sh](../drivers-evergreen-tools/.evergreen/run-mongodb.sh) script with the environment set for the cluster. It starts the servers with [mongodb-runner](https://github.com/mongodb-js/devtools-shared/tree/main/packages/mongodb-runner):

```sh
MONGODB_VERSION='latest' TOPOLOGY='replica_set' bash $DRIVERS_TOOLS/.evergreen/run-mongodb.sh start
```

> [!NOTE]
> The variable is `MONGODB_VERSION`, not `VERSION`: a plain `VERSION` is silently ignored. If `MONGODB_VERSION` is omitted, `latest-stable` (the newest stable release) is used instead of the nightly build. This applies to every `run-mongodb.sh` example below that doesn't set `MONGODB_VERSION`. `MONGODB_VERSION='latest'` will target the nightly build.

Load the new cluster's URI into the environment:

```sh
source mo-expansion.sh
```

Then run the tests:

```sh
npm run check:test
```

> [!NOTE]
> The command above will run a subset of the tests that work with the standalone server topology since the tests are being run against a standalone server.

[../drivers-evergreen-tools/.evergreen/run-mongodb.sh](../drivers-evergreen-tools/.evergreen/run-mongodb.sh) has a number of settings that can enabled using env vars. Take a look at that script/repo for more information.

The output will show how many tests passed, failed, and are pending. Tests that we have indicated should be skipped using `.skip()` will appear as pending in the test results. See [Mocha's documentation][mocha-skip] for more information.

In the following subsections, we'll dig into the details of running the tests.

### Testing With Authorization-Enabled

By default, the integration tests run with auth-enabled and the `run-mongodb.sh` script will run with auth enabled when the `AUTH` variable is set to `auth`. Tests can be run locally without auth by setting the environment variable `AUTH` to the value of `noauth`.  This must be a two-step process of starting a server without auth-enabled and then running the tests without auth-enabled.

```shell
AUTH='noauth' TOPOLOGY='server' bash $DRIVERS_TOOLS/.evergreen/run-mongodb.sh start
AUTH='noauth' npm run check:test
```

### Testing Different MongoDB Topologies

As we mentioned earlier, the tests check the topology of the MongoDB server being used and run the tests associated with that topology. Tests that don't have a matching topology will be skipped.

In the steps above, we started a standalone server:

```sh
TOPOLOGY='server' bash $DRIVERS_TOOLS/.evergreen/run-mongodb.sh start
```

You can use the same [run-mongodb.sh](../drivers-evergreen-tools/.evergreen/run-mongodb.sh) script to start a replica set or sharded cluster by passing the appropriate option:
```sh
TOPOLOGY='replica_set' bash $DRIVERS_TOOLS/.evergreen/run-mongodb.sh start
```
or
```sh
TOPOLOGY='sharded_cluster' bash $DRIVERS_TOOLS/.evergreen/run-mongodb.sh start
```
If you are running more than a standalone server, make sure your `ulimit` settings are in accordance with [MongoDB's recommendations][mongodb-ulimit]. Changing the settings on the latest versions of macOS can be tricky. See [this article][macos-ulimt] for tips. (You likely don't need to do the complicated `maxproc` steps.)

Each `run-mongodb.sh start` stops any cluster it started before and starts from a clean configuration. To stop the cluster without starting a new one, run:
```sh
bash $DRIVERS_TOOLS/.evergreen/run-mongodb.sh stop
```

You can prefix `npm test` with a `MONGODB_URI` environment variable to point the tests to a specific deployment. For example, for a standalone server, you might use:

```sh
MONGODB_URI=mongodb://localhost:27017 npm test
```

For a replica set, you might use:

```sh
MONGODB_URI=mongodb://localhost:31000,localhost:31001,localhost:31002/?replicaSet=rs npm test
```

### Running Individual Tests

The easiest way to run a single test is by appending `.only()` to the test context you want to run. For example, you could update a test function to be:

```JavaScript
it.only('cool test', function() {})
```

Then, run the test using `npm run check:test` for a functional or integration test or
`npm run check:unit`
for a unit test. See [Mocha's documentation][mocha-only] for more detailed information on `.only()`.

Another way to run a single test is to use Mocha's `grep` flag. For functional or integration tests, run:
```sh
npm run check:test -- -g <test name>
```
For unit tests, run:
```sh
npm run check:unit -- -g <test name>
```
See the [Mocha documentation][mocha-grep] for information on the `grep` flag.

## Running the Tests in Evergreen

[Evergreen][evergreen-wiki] is the continuous integration (CI) system we use. Evergreen builds are automatically run whenever a pull request is created or when commits are pushed to particular branches (e.g., `main`, `4.0`, and `3.6`).

Each Evergreen build runs the test suite against a variety of build variants that include a combination of topologies, special environments, and operating systems. By default, commits in pull requests only run a subset of the build variants in order to save time and resources. To configure a build, update `.evergreen/config.yml.in` and then generate a new Evergreen config via:

```sh
node .evergreen/generate_evergreen_tasks.js
```

### Manually Kicking Off Evergreen Builds

Occasionally, you will want to manually kick off an Evergreen build in order to debug a test failure or to run tests against uncommitted changes.

#### Evergreen UI

You can use the Evergreen UI to choose to rerun a task (an entire set of test automation for a given topology and environment). Evergreen does not allow you to rerun an individual test.

#### Evergreen CLI

You can also choose to run a build against code on your local machine that you have not yet committed by running a pre-commit patch build.

##### Setup

Begin by setting up the Evergreen CLI.

1. Download and install the Evergreen CLI according to the instructions in the [Evergreen Documentation][evergreen-docs].
1. Be sure to create `evergreen.yml` as described in the documentation.
1. Add the Evergreen binary to your path.

##### Running the Build

Once you have the Evergreen CLI setup, you are ready to run a build. Keep in mind that if you want to run only a few tests, you can append `.only()` as described in the [section above on running individual tests](#running-individual-tests).

1. In a terminal, navigate to your node driver directory:

   ```sh
   cd node-mongodb-native
   ```

1. Use the Evergreen `patch` command. `-y` skips the confirmation dialog. `-u` includes uncommitted changes. `-p [project name]` specifies the Evergreen project. `--browse` opens the patch URL in your browser.

   ```sh
   evergreen patch -y -u -p mongo-node-driver-next --browse
   ```

1. In your browser, select the build variants and tasks to run.

## Using a Pre-Release Version of a Dependent Library

You may want to test the driver with a pre-release version of a dependent library (e.g., [bson][js-bson]).
Follow the steps below to do so.

1. Open [package.json](../package.json)
1. Identify the line that specifies the dependency
1. Replace the version number with the commit hash of the dependent library. For example, you could use a particular commit for the [js-bson][js-bson] project on GitHub: `"bson": "mongodb/js-bson#e29156f7438fa77c1672fd70789d7ade9ca65061"`
1. Run `npm install` to install the dependency

Now you can run the automated tests, run manual tests, or kick off an Evergreen build from your local
repository.

### BSON Compatibility Variant

We have a variant called "BSON compatibility tests", which checks out a released driver tag, installs `bson` from the tip of `js-bson`, then runs that tag's test suite. This is done to verify that the latest `bson` releases continue to work with an existing application, which in this case is Node Driver + Tests + MongoDB Server.

This variant pins two concepts for the app, and they need to be updated together:
- `SOURCE_REV` pins the driver + test source
- `VERSION` pins the MongoDB server that the tests run against
  - NOTE: value of "8.0" is not a pin, since it will resolve "8.0.x", and will be different depending on what versions are available. Use a full version like "8.0.26" or "v8.0-perf" to pin the server.

When you move `SOURCE_REV` to a newer tag, move `VERSION` to the latest patch release of the server line that is available at that time (for example, `8.0.32` for `v8.0.0-alpha`). The tag brings the tests that existed when it was released, and those tests can rely on server features that older builds of the same line don't have. For example, the SDAM "Connection Pool Backpressure" prose test sets `ingressConnectionEstablishmentRateLimiterEnabled`, which 8.0.1 (`v8.0-perf`) doesn't support.

The "BSON compatibility tests" variant DOES NOT run on pull requests by default. If you are making changes to the variant, they need to be tested by explicitly running them in Evergreen or with a manual patch:
```sh
evergreen patch -u -y -f --browse -d "NODE-XXXX: <what changed>" -v "BSON compatibility tests" -t all
```

## Manually Testing the Driver

You may want to manually test changes you have made to the driver. The steps below will walk you through how to create a new Node project that uses your local copy of the Node driver. You can
modify the steps to work with existing Node projects.

1. Navigate to a new directory and create a new Node project by running `npm init` in a terminal and working through the interactive prompts. A new file named `package.json` will be created for you.
1. In `package.json`, create a new dependency for `mongodb` that points to your local copy of the driver. For example:
   ```JSON
   "dependencies": {
     "mongodb": "/path-to-your-copy-of-the-driver-repo/node-mongodb-native"
   }
   ```
1. Run `npm install` to install the dependency.
1. Create a new file that uses the driver to test your changes. See the [MongoDB Node.js Quick Start Repo][node-quick-start] for example scripts you can use.

> **Note:** When making driver changes, you will need to run `npm run build:ts` with each change in order for it to take effect.

## Writing Tests

> TODO: flesh this section out more

### Framework

We use `mocha` to construct our test suites and `chai` to assert expectations.

Some special notes on how mocha works with our testing setup:

- `before` hooks will run even if a test is skipped by the environment it runs on.
  - So, for example, if your `before` hook does logic that can only run on a certain server version you can't depend on your test block metadata to filter for that.
- `after` hooks cannot be used to clean up clients because the session leak checker currently runs in an `afterEach` hook, which would be executed before any `after` hook has a chance to run

### Skipping Tests

Not all tests are able to run in all environments and some are unable to run at all due to known bugs.

When marking a test to be skipped, be sure to include a `skipReason`, so that it can be added to the test run printout.

```javascript
// skipping an individual test
it.skip('should not run', () => { /* test */ }).skipReason = 'TODO: NODE-1234';

// skipping a set of tests via beforeEach
beforeEach(() => {
   if (/* some condition */) {
      this.currentTest.skipReason = 'requires <run condition> to run';
      this.skip();
   }
});
```

## Running Benchmarks

```sh
npm run check:bench
```

Refer to the `run-spec-benchmark-tests-node-server` task for Node.js version, MongoDB server version, and platform that we run benchmarks against in CI.

The server is run in standalone mode and the server versions are aliased by this script: https://github.com/mongodb-labs/drivers-evergreen-tools/blob/5048cca80e9ca62642409de2d401058bbd7057fa/.evergreen/mongodl.py#L58 check the latest version to see what alias the driver is running against.

The host used is described in detail here: https://spruce.mongodb.com/distro/rhel90-dbx-perf-large/settings/general (Auth required to view)

Here is a rough list of the key configurations:

- cpu: Intel(R) Xeon(R) Platinum 8259CL CPU @ 2.50GHz
- cores: 16
- arch: x64
- os: RHEL 9.0 linux (5.14.0-70.75.1.el9_0.x86_64)
- ram: 64 GB

It is best to try reproductions against as similar a deployment as possible to isolate regressions.

### Configuration

The benchmarks can be directed to test different settings and driver versions.

The following are environment variables and how the benchmark runner uses them:

- `MONGODB_DRIVER_PATH` - (default: current working driver) if set MUST be set to the directory a driver version is in, usually another clone of the driver checked out to a different revision.
- `MONGODB_CLIENT_OPTIONS` - (default: empty object) if set MUST be a JSON string that will be parsed and passed as the second argument to the MongoClient constructor.
- `MONGODB_URI` - (default: `mongodb://127.0.0.1:27017`) if set MUST be a valid MongoDB connection string and it will be used as the host the benchmarks will run against.

It may be desirable to test how changes to `BSON` impact the driver's performance.

To do this:
- clone the changed version of BSON
  - run the build script for that repo (usually done by `npm install` for you)
- run `npm link`
- over in the driver repo run `npm link bson`

When you run the benchmarks verify that the BSON version has been picked by the version references that are printed out:

```md
- cpu: Apple M1 Max
- cores: 10
- arch: arm64
- os: darwin (23.6.0)
- ram: 32GB
- node: v22.6.0
- driver: 6.11.0 (df3ea32a9): .../mongodb
  - options {}
- bson: 6.10.1 (installed from npm): (.../mongodb/node_modules/bson)
```

## Secrets

Secrets needed for testing in special environments are managed in a drivers-wide AWS secrets manager vault.

drivers-evergreen-tools contains scripts that can fetch secrets from secrets manager for local use and use in CI in the [.evergreen/secrets_handling folder](https://github.com/mongodb-labs/drivers-evergreen-tools/blob/master/.evergreen/secrets_handling/README.md).

Local use of secrets manager requires:

- the AWS SDK installed
- an AWS profile with access to the AWS vault has been configured

(see instructions in the secrets handling readme).

### CSFLE

Here's an example usage of the tooling in drivers-evergreen-tools that configures credentials for CSFLE:

```bash
bash ${DRIVERS_TOOLS}/.evergreen/secrets_handling/setup-secrets.sh drivers/csfle
source secrets-export.sh
```

1. The `setup-secrets` script authenticates with AWS, fetches credentials and writes them to a bash file called `secrets-export.sh`.
2. The setup-secrets accepts a space separated list of all the vaults from which to fetch credentials.  in this case, we fetch credentials from the `drivers/csfle` vault.
3. Source `secrets-export.sh` to load the credentials into the environment.

> [!IMPORTANT]
> Make sure `secrets-export.sh` is in the .gitignore of any Github repo you might be using these tools in to avoid leaking credentials.  This is already done for this repo.

### AWS Profile

These instructions will help you locally configure profile-based AWS credentials.

Setup an AWS_PROFILE locally to be able to use AWS and to run AWS tests locally.

1. Get SSO sign-in info from AWS
   1. Navigate to https://corp.mongodb.com/app/UserHome
   2. Open AWS
   3. Choose `Drivers` account
   4. Choose `drivers-test-secrets-role`
   5. Click `Access Keys`
   6. Copy down `SSO start URL` and `SSO Region`
2. Sign in locally
   1. Run `aws configure sso-session`
   2. Pick a name, like `drivers-test-secrets-session`
   3. Specify `SSO start URL` and `SSO Region` from earlier steps
3. Add a profile
   1. Add the following profile to `~/.aws/config`

   ```ini
   [profile drivers-test-secrets-role-857654397073]
   sso_session = drivers-test-secrets-session
   sso_account_id = 857654397073
   sso_role_name = drivers-test-secrets-role
   ```

## Testing with Special Environments

In order to test some features, you will need to generate and set a specialized group of environment variables. The subsections below will walk you through how to generate and set the environment variables for these features.

We recommend using a different terminal for each specialized environment to avoid the environment variables from one specialized environment impacting the test runs for another specialized environment.

Before you begin any of the subsections below, ensure the drivers-evergreen-tools submodule is updated:

```sh
git submodule init
git submodule update
```

We recommend creating an environment variable named `DRIVERS_TOOLS` that stores the path to the `driver-evergreen-tools` submodule (code examples in this section will assume this has been done):

```sh
export DRIVERS_TOOLS="./drivers-evergreen-tools"
```

### Load Balanced

The following steps will walk you through how to start and test a load balancer.

1. Start a sharded cluster with two `mongos`, so you have a URI similar to `MONGODB_URI=mongodb://host1,host2/`. The server must be version 5.2.0 or higher.
    Create the config server:
    ```sh
    mongod --configsvr --replSet test --dbpath config1 --bind_ip localhost --port 27217
    ```

    Initiate the config server in the shell:
    ```sh
    mongosh "mongodb://localhost:27217" --eval "rs.initiate( { _id: 'test', configsvr: true, members: [ { _id: 0, host: 'localhost:27217' } ] })"
    ```

    Create shard replica sets:
    ```sh
    mongod --shardsvr --replSet testing  --dbpath repl1 --bind_ip localhost --port 27218 --setParameter enableTestCommands=true
    mongod --shardsvr --replSet testing  --dbpath repl2 --bind_ip localhost --port 27219 --setParameter enableTestCommands=true
    mongod --shardsvr --replSet testing  --dbpath repl3 --bind_ip localhost --port 27220 --setParameter enableTestCommands=true
    ```

    Initiate replica set in the shell:
    ```sh
    mongosh "mongodb://localhost:27218" --eval "rs.initiate( { _id: 'testing', members: [ { _id: 0, host: 'localhost:27218' }, { _id: 1, host: 'localhost:27219' }, { _id: 2, host: 'localhost:27220' }] })"
    ```

    Create two `mongos` running on ports `27017` and `27018`:
    ```sh
    mongos --configdb test/localhost:27217 --bind_ip localhost --setParameter enableTestCommands=1 --setParameter loadBalancerPort=27050
    mongos --configdb test/localhost:27217 --port 27018 --bind_ip localhost --setParameter enableTestCommands=1 --setParameter loadBalancerPort=27051
    ```

    Initiate cluster on `mongos` in shell:
    ```sh
    mongosh "mongodb://localhost:27017" --eval "sh.addShard('testing/localhost:27218,localhost:27219,localhost:27220')"
    mongosh "mongodb://localhost:27017" --eval "sh.enableSharding('test')"
    ```
1. An alternative way to the fully manual cluster setup is to use `mlaunch`:
   Initialize the sharded cluster via `mlaunch` in a new empty directory:
   ```shell
   mlaunch init --dir data --ipv6 --replicaset --nodes 2 --port 51000 --name testing --setParameter enableTestCommands=1 --sharded 1 --mongos 2
   ```

   `mlaunch` will then start up the sharded cluster. Once it finishes, stop the cluster:
   ```shell
   mlaunch stop
   ```

   When `mlaunch` has stopped the cluster, navigate to the `data` directory and edit the `.mlaunch_startup` file:
   - Add `--setParameter loadBalancerPort=27050` to the first `mongos` configuration at the bottom of the file.
   - Add `--setParameter loadBalancerPort=27051` to the second `mongos` configuration at the bottom of the file.

   Navigate back up to the root directory where `mlaunch` was initialized and restart:
   ```sh
   mlaunch start
   ```

1. Create an environment variable named `MONGODB_URI` that stores the URI of the sharded cluster you just created. For example:
   ```sh
   export MONGODB_URI="mongodb://host1,host2/"
   ```
1. Install the HAProxy load balancer. For those on macOS, you can install HAProxy with:
   ```sh
   brew install haproxy
   ```
1. Start the load balancer by using the [run-load-balancer script](https://github.com/mongodb-labs/drivers-evergreen-tools/blob/master/.evergreen/run-load-balancer.sh) provided in `drivers-evergreen-tools`.
   ```sh
   bash $DRIVERS_TOOLS/.evergreen/run-load-balancer.sh start
   ```
   A new file name `lb-expansion.yml` will be automatically created. The contents of the file will be similar in structure to the code below.
   ```yaml
   SINGLE_MONGOS_LB_URI: 'mongodb://127.0.0.1:8000/?loadBalanced=true'
   MULTI_MONGOS_LB_URI: 'mongodb://127.0.0.1:8001/?loadBalanced=true'
   ```
1. Generate a sourceable environment file from `lb-expansion.yml` by running the following command:
   ```sh
   cat lb-expansion.yml | sed 's/: /=/g' > lb.env
   ```
   A new file name `lb.env` is automatically created.
1. Source the environment variables using a command like `source lb.env`.
1. Export **each** of the environment variables that were created in `lb.env`. For example:
   ```sh
   export SINGLE_MONGOS_LB_URI
   ```
1. Export the `LOAD_BALANCER` environment variable to `true`:
   ```sh
   export LOAD_BALANCER='true'
   ```
1. Disable auth for tests:
   ```sh
   export AUTH='noauth'
   ```
1. Run the test suite as you normally would:
   ```sh
   npm run check:test
   ```
   Verify that the output from Mocha includes `[ topology type: load-balanced ]`. This indicates the tests successfully accessed the specialized environment variables for load balancer testing.
1. When you are done testing, shutdown the HAProxy load balancer:
   ```sh
   bash $DRIVERS_TOOLS/.evergreen/run-load-balancer.sh stop
   ```

### Client-Side Field-Level Encryption (CSFLE)

The following steps will walk you through how to run the tests for CSFLE.

1. Install [MongoDB Client Encryption][npm-csfle] if you haven't already:
```bash
npm install mongodb-client-encryption
```
> [!NOTE]
> If developing changes in `mongodb-client-encryption`, you can link it locally using `etc/tooling/fle.sh`.

2. Load FLE credentials and download crypt_shared

This must be run inside a bash or zsh shell.

```bash
source .evergreen/setup-fle.sh
```

> [!NOTE]
> By default, `setup-fle.sh` installs crypt_shared.  If you want to test with mongocryptd instead, set the RUN_WITH_MONGOCRYPTD environment variable before
> sourcing `setup-fle.sh`.

3. Run the functional tests:
```bash
export TEST_CSFLE=true
npm run check:test
```

The output of the tests will include sections like "Client-Side Encryption Corpus", "Client-Side Encryption Functional", "Client-Side Encryption Prose Tests", and "Client-Side Encryption".

### Deployed KMS Tests

CSFLE supports automatic KMS credential fetching for Azure, GCP and AWS.  In order to e2e test GCP and Azure, we must run the tests on an actual GCP or Azure host (our ).  This is supported by drivers-evergreen-tools.

The basic idea is to

1. Provision an Azure or GCP server.
2. Set up a cluster on the server.
3. Copy the driver and tests to the server and run the tests on the server.
4. Copy the results back.

All of this is handled in the csfle/azurekms and csfle/gcpkms folders in drivers-evergreen-tools.

> [!IMPORTANT]
> Azure VMs and GCP VMs must be destroyed with their corresponding `teardown.sh` scripts.

#### Azure KMS

1. Provision an Azure server.  You must set the `AZUREKMS_VMNAME_PREFIX` variable:

```bash
export AZUREKMS_VMNAME_PREFIX: "NODE_DRIVER"
bash ${DRIVERS_TOOLS}/.evergreen/csfle/azurekms/setup.sh
```

2. Comment out the following line in `run-deployed-azure-kms-tests.sh`:

```bash
source $DRIVERS_TOOLS/.evergreen/init-node-and-npm-env.sh
```

3. Run the tests:

```bash
bash .evergreen/run-deployed-azure-kms-tests.sh
```

#### GCP KMS

1. Provision an GCP server.

```bash
bash ${DRIVERS_TOOLS}/.evergreen/csfle/gcpkms/setup.sh
```

1. Comment out the following line in `run-deployed-gcp-kms-tests.sh`:

```bash
source $DRIVERS_TOOLS/.evergreen/init-node-and-npm-env.sh
```

3. Run the tests:

```bash
bash .evergreen/run-deployed-gcp-kms-tests.sh
```


### Deployed Atlas Tests

#### Launching an Atlas Cluster

Using drivers evergreen tools, run the `setup-atlas-cluster` script.  You must also set the CLUSTER_PREFIX environment variable.

```bash
CLUSTER_PREFIX=dbx-node-lambda bash ${DRIVERS_TOOLS}/.evergreen/atlas/setup-atlas-cluster.sh
```

The URI of the cluster is available in the `atlas-expansions.yml` file.

#### Search Indexes

1. Set up an Atlas cluster, as outlined in the "Launching an Atlas Cluster" section.
2. Add the URI of the cluster to the environment as the MONGODB_URI environment variable.
3. Run the tests with `npm run check:search-indexes`.

#### Deployed Lambda Tests

TODO(NODE-6698): Update deployed lambda test section.

### Kerberos Tests

You must be in an office or connected to the VPN to run these tests.

Run `bash .evergreen/run-kerberos-tests.sh`.

### AWS Authentication tests

> [!NOTE]
> AWS ECS tests have a different set up process.  Don't even bother running these locally, just pray to the CI gods that things work and you never have to touch these tests.

AWS tests require a cluster configured with MONGODB_AWS auth enabled.  This is easy to set up using drivers-evergreen-tools
by specifying the `aws-auth.json` orchestration file (this is what CI does).

1. Set up your cluster and export the URI of your cluster as MONGODB_URI.
2. Choose your configuration and set the relevant environment variables.

Do you want the AWS SDK to be installed while running auth?  If not, set MONGODB_AWS_SDK to false.

Choose your AWS authentication credential type and export the `AWS_CREDENTIAL_TYPE` type with the chosen value:

| AWS Credential Type | Explanation                                                                                     |
| ------------------- | ----------------------------------------------------------------------------------------------- |
| regular             | The AWS credentials are present in the URI as username:password                                 |
| env-creds           | AWS credentials are loaded into the environment as AWS_ACCESS_KEY_ID and  AWS_SECRET_ACCESS_KEY |
| assume-role         | The machine assumes a particular authentication role, associated with the machine               |
| ec2                 | The driver authenticates against a local endpoint (on an AWS ec2 instance)                      |
| web-identity        | Credentials are sourced from an AssumeRoleWithWebIdentity                                       |
| session-creds       | Similar to env-creds, but the credentials are temporary and include a session token             |

1. Run the `bash .evergreen/run-mongodb-aws-tests.sh`.

An example of performing the above is [`etc/run-aws-integ-tests.sh`](etc/run-aws-integ-tests.sh).

#### Running AWS tests

Once you have the AWS Profile configured locally (see section "AWS Profile" for more info), you can run tests like this:

```sh
export AWS_CREDENTIAL_TYPE="session-creds" # session-creds || env-creds
export MONGODB_VERSION="latest"
export NODE_LTS_VERSION="24"
export AUTH="auth"
export ORCHESTRATION_FILE="auth-aws.json"
export TOPOLOGY="server"
export NODE_DRIVER="$DRIVERS_TOOLS/.."
export AWS_PROFILE="drivers-test-secrets-role-857654397073"

# Login with AWS Profile
aws sso login --sso-session drivers-test-secrets-session

# Install dependencies
bash ${NODE_DRIVER}/.evergreen/install-dependencies.sh

# Start the server
bash ${DRIVERS_TOOLS}/.evergreen/run-mongodb.sh start

bash ${NODE_DRIVER}/.evergreen/run-mongodb-aws-test.sh
```

### Container Tests

It may become required to run tests or debug code inside a live Azure or GCP container. The best way to do this is to leverage
our existing integration test suite and run Evergreen patches against a single integration test.

_Note that in cases where the tests need to run longer than one hour to ensure that tokens expire
that the mocha timeout must be increased in order for the test not to timeout._

### Disaggregated Storage (DSC)

A disaggregated storage cluster (DSC) is a replica set whose storage is provided by a separate storage service (SLS)
instead of a local disk. The `ubuntu2404-test-dsc` variant runs the integration suite against a three-member DSC
replica set started by [`drivers-evergreen-tools/.evergreen/disagg`](https://github.com/mongodb-labs/drivers-evergreen-tools/tree/master/.evergreen/disagg)
(the `start dsc` and `stop dsc` functions in `.evergreen/config.in.yml`). The SLS images are in a private ECR registry,
so the deployment needs an x86_64 Linux host with Docker and AWS credentials for the role in that README; running it
locally is not supported. The SLS image is pinned with `DSC_SLS_TAG` in `.evergreen/generate_evergreen_tasks.js`,
because the newest images do not always start; to try a different image, change that tag. The SLS container logs are
attached to each task as `sls-logs.txt.gz`.

The server does not report whether it uses disaggregated storage, so the test environment sets `DSC=on`. Tests that
cannot pass against a DSC are skipped with:

- the `dsc` [runOnRequirement](https://github.com/mongodb/specifications/blob/master/source/unified-test-format/unified-test-format.md#runonrequirement)
  (`require`, `forbid` or `allow`) in unified spec tests
- `requires: { dsc: 'disabled' }` metadata in other tests (or `'enabled'` for tests that only run against a DSC)

For example, DSC test deployments have no electable secondary, so tests that step down the primary with
`replSetStepDown` are skipped.

### Node-less Runtime Testing

We are starting to remove explicit Node requirements, and are making it possible for users to provide us with the required functionality.

To that end, need to run our tests in a Node-less environment. These tests need to fail if our code erroneously uses Node.

#### Design

The approach we are taking is to modify our unit and integration tests to run against a patched version of the driver, where any illegal `require` calls are blocked.

Here are a few of the relevant components of this system:

1. [test/mongodb_all.ts](test/mongodb.ts)
   - Test entrypoint that exports Driver and all internal types.
2. [etc/bundle-driver.mjs](etc/bundle-driver.mjs)
   - Creates a CommonJS bundle (Driver and all internal types) from `test/mongodb_all.ts`.
3. [test/tools/runner/vm_context_helper.ts](./tools/runner/vm_context_helper.ts)
   - Special VM that blocks specific `require` calls.
4. [test/mongodb_bundled.ts](./mongodb_bundled.ts)
   - Exports MongoDB from CommonJS bundle created by `etc/bundle-driver.mjs`, using `vm_context_helper.ts` to detect usages of blocked `require` calls.
   - This file is currently maintained by hand and needs to export types explicitly. We may want to generate this file as well.
5. [test/mongodb.ts](./mongodb.ts)
   - Generated "barrel file". It exports either `test/mongodb.ts` (Driver + all internal types) or `test/mongodb_bundled.ts` (Driver + all internal types, loaded from bundle, and using `vm_context_helper.ts` to block `require` calls.)
6. [etc/build-runtime-barrel.mjs](./etc/build-runtime-barrel.mjs)
   - Generates the barrel file `test/mongodb.ts` based on `MONGODB_BUNDLED` env var.

#### Running tests in Node-less Runtime

To run opted-in unit or integration tests in a Node-less runtime, run:

   `npm run check:unit-bundled`
or
   `npm run check:test-bundled`

Either command will:

1. Create a bundle from `test/mongodb.ts`
2. Regenerate the barrel file to export from the generated bundle
3. Run unit or integ tests

Note: the barrel file will point to the bundle after either script is used.
You can either revert that change, or run `npm run switch:to-unbundled` to use the unbundled imports.

## GCP

1. Add a new GCP prose test to `test/integration/auth/mongodb_oidc_gcp.prose.06.test.ts` that mimics the behaviour that
needs to be tested.
2. Ensure that the test has the `only` attribute so only it will run.
3. For additional Node.js options (like HTTP debug), add them to `GCPOIDC_TEST_CMD` in `.evergreen/run-oidc-tests-gcp.sh`
4. Create an evergreen patch and schedule only the `oidc-auth-test-gcp-latest` variant.

## Azure

1. Add a new Azure prose test to `test/integration/auth/mongodb_oidc_azure.prose.05.test.ts` that mimics the behaviour that
needs to be tested.
2. Ensure that the test has the `only` attribute so only it will run.
3. For additional Node.js options (like HTTP debug), add them to `AZUREOIDC_TEST_CMD` in `.evergreen/run-oidc-tests-azure.sh`
4. Create an evergreen patch and schedule only the `oidc-auth-test-azure-latest` variant.

## AWS

1. Add a new AWS prose test to `test/integration/auth/mongodb_oidc_k8s.prose.07.test.ts` that mimics the behaviour that
needs to be tested.
2. Ensure that the test has the `only` attribute so only it will run.
3. For additional Node.js options (like HTTP debug), add them to `K8S_TEST_CMD` in `.evergreen/run-oidc-tests-k8s.sh`
4. Create an evergreen patch and schedule only the `oidc-auth-test-k8s-latest-aks` variant.

### Running tests with TLS

We tests TLS in two suites in CI:

- For each node version and platform, we run a small test suite that confirms TLS works.
- We run the full test suite on Linux, on latest Nodejs and on all topologies, to confirm that our full test suite works with TLS enabled.

Setting up a local environment is the same for both suites.

First, configure a server with TLS enabled by following the steps in [Runing the Tests Locally](#Running-the-Tests-Locally) with the environment
variable `SSL=SSL` set.

Then, in addition to setting the `MONGODB_URI` environment varialbe, set the following environment variables:

```bash
export SSL='ssl' # enable TLS

# TLS certificates
export TLS_KEY_FILE="$DRIVERS_TOOLS/.evergreen/x509gen/client.pem"
export TLS_CA_FILE="$DRIVERS_TOOLS/.evergreen/x509gen/ca.pem"
export TLS_CRL_FILE="$DRIVERS_TOOLS/.evergreen/x509gen/crl.pem"
```

Then run the TLS tests:

- If running the integration test suite, run `npm run check:test`
- If running the manual TLS tests, run `npm run check:tls`


### TODO Special Env Sections

- LDAP
- Snappy (maybe in general, how to test optional dependencies)
- Atlas connectivity

[mocha]: https://mochajs.org/
[mocha-skip]: https://mochajs.org/#inclusive-tests
[mongodb-ulimit]: https://www.mongodb.com/docs/manual/reference/ulimit/#recommended-ulimit-settings
[macos-ulimt]: https://wilsonmar.github.io/maximum-limits/
[mocha-only]: https://mochajs.org/#exclusive-tests
[mocha-grep]: https://mochajs.org/#command-line-usage
[evergreen-docs]: https://github.com/evergreen-ci/evergreen/wiki/Using-the-Command-Line-Tool
[evergreen-wiki]: https://github.com/evergreen-ci/evergreen/wiki
[driver-specs]: https://github.com/mongodb/specifications
[node-quick-start]: https://github.com/mongodb-developer/nodejs-quickstart
[js-bson]: https://github.com/mongodb/js-bson
[npm-csfle]: https://www.npmjs.com/package/mongodb-client-encryption
[atlas-api-key]: https://docs.atlas.mongodb.com/tutorial/configure-api-access/organization/create-one-api-key
[scram-auth]: https://docs.atlas.mongodb.com/security-add-mongodb-users/#database-user-authentication

## Testing driver changes with mongosh

These steps require `mongosh` to be available locally. Clone it from GitHub.

`mongosh` uses a `lerna` monorepo. As a result, `mongosh` contains multiple references to the `mongodb` package
in their `package.json`s.

Set up `mongosh` by following the steps in the `mongosh` readme.

### Point mongosh to the driver

mongosh contains a script that does this. To use the script, create an environment
 variable `REPLACE_PACKAGE` that contains a string in the form
`mongodb:<path to your local instance of the driver>`. The package replacement script will replace
all occurrences of `mongodb` with the local path of your driver.

An alternative, which can be useful for
testing a release, is to first run `npm pack` on the driver. This generates a tarball containing all the code
that would be uploaded to `npm` if it were released. Then, set the environment variable `REPLACE_PACKAGE`
with the full path to the file.

Once the environment variable is set, run replace package in `mongosh` with:
```sh
npm run replace:package
```

### Run specific package tests

`mongosh`'s readme documents how to run its tests. Most likely, it isn't necessary to run all of mongosh's
tests. The `mongosh` readme also documents how to run tests for a particular scope. The scopes are
listed in the `generate_mongosh_tasks.js` evergreen generation script.

For example, to run the `service-provider-server` package, run the following command in `mongosh`:

```shell
lerna run test --scope @mongosh/service-provider-server
```
