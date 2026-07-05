import { app } from './src/app.js';
import { config } from './src/config/env.js';

app.listen(config.port, () => {
  console.log(`Backend listening on port ${config.port} [${config.nodeEnv}]`);
});
