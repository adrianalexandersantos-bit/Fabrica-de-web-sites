import { localFsTarget } from './localfs.js';
import { sshTarget } from './ssh.js';
import { NotConfiguredError } from '../../lib/errors.js';
import { parseJson } from '../../db/index.js';

export function targetFor(domain) {
  const cfg = typeof domain.publish_target === 'string' ? parseJson(domain.publish_target, {}) : domain.publish_target || {};
  if (cfg.type === 'localfs') return localFsTarget(cfg);
  if (cfg.type === 'ssh') return sshTarget(cfg);
  throw new NotConfiguredError(`El dominio ${domain.hostname} no tiene destino de publicación configurado`);
}
