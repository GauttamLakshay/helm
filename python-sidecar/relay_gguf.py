"""Optional single-shot local inference for Local Relay. No model downloads."""
import argparse
from pathlib import Path
import sys


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("model", type=Path)
    parser.add_argument("--context", default=8192, type=int)
    parser.add_argument("--max-output", default=1024, type=int)
    args = parser.parse_args()
    if not args.model.is_file() or args.model.suffix.lower() != ".gguf":
        parser.error("Select an existing local GGUF chat model.")
    try:
        from llama_cpp import Llama
    except ImportError:
        parser.error("Install llama-cpp-python in the Python environment running this worker.")
    prompt = sys.stdin.buffer.read().decode("utf-8")
    model = Llama(model_path=str(args.model), n_ctx=args.context, verbose=False)
    result = model.create_chat_completion(
        messages=[{"role": "user", "content": prompt}],
        max_tokens=args.max_output,
        temperature=0.2,
    )
    sys.stdout.buffer.write(result["choices"][0]["message"]["content"].encode("utf-8"))


if __name__ == "__main__":
    main()
