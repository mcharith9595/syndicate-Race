#[cfg(not(target_arch = "wasm32"))]
fn main() {
    game_core::run_desktop();
}

#[cfg(target_arch = "wasm32")]
fn main() {
    game_core::web_entry::run_web();
}
