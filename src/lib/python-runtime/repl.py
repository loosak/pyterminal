"""REPL glue, executed by repl.worker.ts in its own namespace so the user's
__main__ stays clean (no `console`, `run`, ... leaking into dir())."""

import __main__
import builtins
import linecache
import sys
import traceback

import repl_bridge  # JS module registered by the worker
from pyodide.code import eval_code_async
from pyodide.console import BANNER, PyodideConsole, repr_shorten


class _Exit:
    """exit()/quit() would raise SystemExit out of the event loop; explain instead."""

    msg = "There is no process to exit here; reload the page to restart."

    def __repr__(self):
        return self.msg

    def __call__(self, *_):
        print(self.msg, file=sys.stderr)


builtins.exit = builtins.quit = _Exit()

console = PyodideConsole(
    __main__.__dict__,
    stdout_callback=repl_bridge.stdout,
    stderr_callback=repl_bridge.stderr,
)


async def run(line):
    """Push one line. Returns [status, text] for the terminal to render."""
    fut = console.push(line)
    if fut.syntax_check == "incomplete":
        return ["incomplete", ""]
    if fut.syntax_check == "syntax-error":
        fut.exception()  # mark the rejection as retrieved
        return ["error", fut.formatted_error or "SyntaxError"]
    try:
        res = await fut
    except BaseException:
        return ["error", fut.formatted_error or "Error"]
    if res is None:
        return ["ok", ""]
    builtins._ = res
    return ["result", repr_shorten(res, separator="\n<long output truncated>\n")]


def _format_error(exc, filename):
    """Traceback for `exc` without the frames of this module and of Pyodide, which start at `filename`."""
    tb = exc.__traceback__
    while tb is not None and tb.tb_frame.f_code.co_filename != filename:
        tb = tb.tb_next
    # a SyntaxError never reaches the user's frames: it formats itself (File "...", line N, caret)
    return "".join(traceback.format_exception(type(exc), exc, tb))


async def execute(source, filename):
    """Run a whole program in the REPL's namespace. Returns [status, text] like run()."""
    # lets tracebacks show the source lines of `filename`
    linecache.cache[filename] = (len(source), None, source.splitlines(True), filename)
    try:
        # PyodideConsole only routes print() to the terminal while it runs a pushed line, so do it here too
        with console.redirect_streams():
            await eval_code_async(source, __main__.__dict__, filename=filename, return_mode="none")
    except SystemExit:
        pass  # sys.exit() ends the program, it is not an error
    except BaseException as exc:
        return ["error", _format_error(exc, filename)]
    return ["ok", ""]


def complete(source):
    items, start = console.complete(source)
    return [items, start]


def reset():
    """Drop a half-typed multi-line block (Ctrl-C)."""
    console.buffer = []
