use wasm_bindgen::prelude::*;
use wasm_bindgen::JsCast;
use web_sys::HtmlCanvasElement;
use winit::event_loop::EventLoop;
use winit::platform::web::{EventLoopExtWebSys, WindowAttributesExtWebSys};
use winit::window::Window;

use crate::GameApp;

/// Browser entrypoint called once by main() on wasm32-unknown-unknown (Trunk).
#[wasm_bindgen]
pub fn run_web() {
    console_error_panic_hook::set_once();
    let _ = console_log::init_with_level(log::Level::Info);

    log::info!("Booting Syndicate Race Web Preview (WebGPU / WebGL2 fallback)");

    let event_loop = EventLoop::new().expect("Failed to create web EventLoop");

    // Pre-attach to <canvas id="apexrust-canvas"> when present in index.html
    let canvas: Option<HtmlCanvasElement> = web_sys::window()
        .and_then(|w| w.document())
        .and_then(|d| d.get_element_by_id("apexrust-canvas"))
        .and_then(|el| el.dyn_into::<HtmlCanvasElement>().ok());

    if let Some(c) = &canvas {
        let _ = c.set_attribute("tabindex", "0");
    }

    let mut attrs = Window::default_attributes().with_title("Syndicate Race — WebGPU Preview");
    if let Some(c) = canvas {
        attrs = attrs.with_canvas(Some(c));
    }

    // Store attributes via spawn_app so winit runs inside requestAnimationFrame
    let app = WebAppShell {
        inner: GameApp::default(),
        initial_attrs: Some(attrs),
    };
    event_loop.spawn_app(app);
}

struct WebAppShell {
    inner: GameApp,
    initial_attrs: Option<winit::window::WindowAttributes>,
}

impl winit::application::ApplicationHandler for WebAppShell {
    fn resumed(&mut self, event_loop: &winit::event_loop::ActiveEventLoop) {
        if self.inner.window.is_none() {
            if let Some(attrs) = self.initial_attrs.take() {
                if let Ok(win) = event_loop.create_window(attrs) {
                    let sz = win.inner_size();
                    let win = std::sync::Arc::new(win);
                    let slot = std::rc::Rc::new(std::cell::RefCell::new(None));
                    let slot_clone = std::rc::Rc::clone(&slot);
                    let win_clone = win.clone();
                    let preset = self.inner.weather_preset;
                    self.inner.pending_web_init = Some(slot);
                    win.request_redraw();
                    self.inner.window = Some(win);
                    wasm_bindgen_futures::spawn_local(async move {
                        let sc = engine_render::VulkanSwapchain::new(
                            win_clone,
                            sz.width.max(1),
                            sz.height.max(1),
                        )
                        .await;
                        let gpu = crate::Phase5Gpu::new(&sc, preset);
                        *slot_clone.borrow_mut() = Some((sc, gpu));
                    });
                    return;
                }
            }
        }
        self.inner.resumed(event_loop);
    }

    fn about_to_wait(&mut self, _event_loop: &winit::event_loop::ActiveEventLoop) {
        if let Some(win) = &self.inner.window {
            win.request_redraw();
        }
    }

    fn window_event(
        &mut self,
        event_loop: &winit::event_loop::ActiveEventLoop,
        id: winit::window::WindowId,
        event: winit::event::WindowEvent,
    ) {
        self.inner.window_event(event_loop, id, event);
    }
}
