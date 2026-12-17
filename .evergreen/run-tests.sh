#!/bin/bash
# set -o xtrace   # Write all commands first to stderr
set -o errexit # Exit the script with error if any of the commands fail

# Supported/used environment variables:
#       AUTH                    Set to enable authentication. Defaults to "noauth"
#       SSL                     Set to enable SSL. Defaults to "nossl"
#       MONGODB_URI             Set the suggested connection MONGODB_URI (including credentials and topology info)
#       MARCH                   Machine Architecture. Defaults to lowercase uname -m
#       SKIP_DEPS               Skip installing dependencies
#       TEST_CSFLE              Set to enforce running csfle tests
#       DSC                     Set to "on" when MONGODB_URI is a disaggregated storage (DSC) deployment

AUTH=${AUTH:-noauth}
MONGODB_URI=${MONGODB_URI:-}
COMPRESSOR=${COMPRESSOR:-}
SKIP_DEPS=${SKIP_DEPS:-true}

if [ "${CLIENT_ENCRYPTION}" == "true" ]; then
  export RUN_WITH_MONGOCRYPTD
  source .evergreen/setup-fle.sh
elif [ "${CLIENT_ENCRYPTION}" != "false" ]; then
  echo "Invalid configuration for CLIENT_ENCRYPTION: ${CLIENT_ENCRYPTION}"
  exit 1
fi

# ssl setup
SSL=${SSL:-nossl}
if [ "$SSL" != "nossl" ]; then
    export TLS_KEY_FILE="$DRIVERS_TOOLS/.evergreen/x509gen/client.pem"
    export TLS_CA_FILE="$DRIVERS_TOOLS/.evergreen/x509gen/ca.pem"
fi

# run tests
echo "Running $AUTH tests over $SSL, connecting to $MONGODB_URI"

if [[ -z "${SKIP_DEPS}" ]]; then
  source "${PROJECT_DIRECTORY}/.evergreen/install-dependencies.sh"
else
  # On Windows, DRIVERS_TOOLS is a C: path but Node may have been installed on Z: (NTFS
  # junction).  Load NODE_ARTIFACTS_PATH written by install-dependencies.sh before calling
  # init so we can restore it if init resolves to the wrong drive.
  _RUN_TESTS_SAVED_NODE_PATH=""
  if [ "${OS:-}" = "Windows_NT" ] && [ -f "${DRIVERS_TOOLS}/.env" ]; then
    _RUN_TESTS_SAVED_NODE_PATH=$(grep '^NODE_ARTIFACTS_PATH=' "${DRIVERS_TOOLS}/.env" | tail -1 | cut -d= -f2-)
  fi
  source $DRIVERS_TOOLS/.evergreen/init-node-and-npm-env.sh
  if [ "${OS:-}" = "Windows_NT" ] && [ -n "$_RUN_TESTS_SAVED_NODE_PATH" ] && ! command -v npm >/dev/null 2>&1; then
    export NODE_ARTIFACTS_PATH="$_RUN_TESTS_SAVED_NODE_PATH"
    export PATH="$NODE_ARTIFACTS_PATH/nodejs/bin:$PATH"
    hash -r
  fi
fi

if [ "$COMPRESSOR" != "" ]; then
  if [[ "$MONGODB_URI" == *"?"* ]]; then
    export MONGODB_URI="${MONGODB_URI}&compressors=${COMPRESSOR}"
  else
    # mongodb-runner URIs end in "/"; strip it so we don't produce "//?", which parses as dbName "/"
    export MONGODB_URI="${MONGODB_URI%/}/?compressors=${COMPRESSOR}"
  fi
fi

npm install @mongodb-js/zstd@alpha
npm install snappy

export AUTH=$AUTH
export SINGLE_MONGOS_LB_URI=${SINGLE_MONGOS_LB_URI}
export MULTI_MONGOS_LB_URI=${MULTI_MONGOS_LB_URI}
export MONGODB_API_VERSION=${MONGODB_API_VERSION}
export MONGODB_URI=${MONGODB_URI}
export LOAD_BALANCER=${LOAD_BALANCER}
export TEST_CSFLE=${TEST_CSFLE}
export COMPRESSOR=${COMPRESSOR}
export DSC=${DSC}
npm run check:integration-coverage
