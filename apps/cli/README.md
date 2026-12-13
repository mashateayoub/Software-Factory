# factory

The command-line client of the Software Factory. It only talks to the factory's API; the factory itself runs elsewhere.

```sh
npm install -g ./software-factory-cli-<version>.tgz
export FACTORY_API_URL=http://127.0.0.1:3100
export FACTORY_API_TOKEN=…   # only if the API asks for one
factory doctor
factory --help
```

It warns when its version differs from the API's.
