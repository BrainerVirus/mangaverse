// tsconfig.core.json maps react and react-dom here. This file is deliberately not a
// module, so `import { x } from 'react'` in the core entry fails with TS2306 instead
// of resolving the devDependency's types.
