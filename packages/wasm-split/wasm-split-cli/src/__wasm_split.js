// when running the harness we need to make sure to uncommon this out...

const early = {};

// Compiles what a page's split point needs beside the main module, instead of once that runs: the
// page names the split point in `<meta name="dx-wasm-split">`.
function loadEarly(parts) {
  const part = document.querySelector('meta[name="dx-wasm-split"]')?.content;
  for (const url of parts[part] ?? []) {
    // One that fails is asked for again when it is needed.
    early[url] = WebAssembly.compileStreaming(fetch(url)).catch(() => {});
  }
}

// Loads a module once, its chunks beside it: what they call of each other goes through the table,
// so only the callback waits for all of them. A load that failed is tried again when asked again.
export function makeLoad(url, deps, fusedImports, initIt) {
  let loading;

  const instantiate = async () => {
    const compiled = await early[url];
    const response = compiled ?? (await fetch(url));
    if (!compiled && !response.ok) throw new Error(`${response.status} ${url}`);
    const initSync = initIt || globalThis.__wasm_split_main_initSync;
    const mainExports = initSync(undefined, undefined);

    let imports = {
      env: {
        memory: mainExports.memory,
      },
      __wasm_split: {
        __indirect_function_table: mainExports.__indirect_function_table,
        __stack_pointer: mainExports.__stack_pointer,
        __tls_base: mainExports.__tls_base,
        memory: mainExports.memory,
      },
    };

    for (let mainExport in mainExports) {
      imports["__wasm_split"][mainExport] = mainExports[mainExport];
    }

    for (let name in fusedImports) {
      imports["__wasm_split"][name] = fusedImports[name];
    }

    const instance = compiled
      ? await WebAssembly.instantiate(compiled, imports)
      : (await WebAssembly.instantiateStreaming(response, imports)).instance;

    for (let name in instance.exports) {
      fusedImports[name] = instance.exports[name];
    }
  };

  return async (callbackIndex, callbackData) => {
    loading ||= Promise.all([...deps.map((dep) => dep()), instantiate()]);
    let loaded = true;
    try {
      await loading;
    } catch (e) {
      loading = undefined;
      loaded = false;
      // A chunk's module says it.
      if (callbackIndex === undefined) throw e;
      console.error("Failed to load wasm-split module", e, url, deps, fusedImports);
    }

    if (callbackIndex !== undefined) {
      const initSync = initIt || globalThis.__wasm_split_main_initSync;
      initSync(undefined, undefined)
        .__indirect_function_table.get(callbackIndex)(callbackData, loaded);
    }
  };
}

let fusedImports = {};
