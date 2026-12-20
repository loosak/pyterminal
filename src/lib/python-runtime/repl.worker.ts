import * as Comlink from 'comlink';
import { Repl } from './repl';

// The Web Worker entry: the interpreter lives here, the page talks to it through Comlink.
const repl = new Repl();
self.onunhandledrejection = repl.handleRejection;
Comlink.expose(repl);
