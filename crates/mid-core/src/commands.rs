use serde_json::{json, Value};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Access {
    Read,
    Add,
    Write,
    Delete,
    AppOnly,
}

pub struct ToolSpec {
    pub name: &'static str,
    pub description: &'static str,
    pub access: Access,
    pub input_schema: fn() -> Value,
}

pub fn inline_schema<T: schemars::JsonSchema>() -> Value {
    let schema = schemars::generate::SchemaSettings::draft2020_12()
        .with(|s| s.inline_subschemas = true)
        .into_generator()
        .into_root_schema_for::<T>();
    serde_json::to_value(schema).unwrap_or_else(|_| json!({ "type": "object" }))
}

pub fn unstring_json_args(input: Value) -> Value {
    match input {
        Value::Object(map) => Value::Object(
            map.into_iter()
                .map(|(k, v)| {
                    let v = match &v {
                        Value::String(s) if s.trim_start().starts_with(['{', '[']) => {
                            serde_json::from_str(s).unwrap_or(v)
                        }
                        _ => v,
                    };
                    (k, v)
                })
                .collect(),
        ),
        other => other,
    }
}

pub fn parse_args<T: serde::de::DeserializeOwned>(input: Value) -> Result<T, String> {
    match serde_json::from_value(input.clone()) {
        Ok(parsed) => Ok(parsed),
        Err(e) => serde_json::from_value(unstring_json_args(input))
            .map_err(|_| crate::tr!("Invalid arguments: {e}", "Ungültige Argumente: {e}")),
    }
}

pub fn unknown_tool(name: &str) -> String {
    crate::tr!("Unknown tool: {name}", "Unbekanntes Tool: {name}")
}

#[doc(hidden)]
#[macro_export]
macro_rules! __mid_access {
    (read) => {
        $crate::commands::Access::Read
    };
    (add) => {
        $crate::commands::Access::Add
    };
    (write) => {
        $crate::commands::Access::Write
    };
    (delete) => {
        $crate::commands::Access::Delete
    };
    (app) => {
        $crate::commands::Access::AppOnly
    };
}

#[doc(hidden)]
#[macro_export]
macro_rules! __mid_call {
    (; $state:expr; $f:path; $($arg:expr),*) => {{
        let conn = $state.conn()?;
        $f(&conn, $($arg),*)
    }};
    (state; $state:expr; $f:path; $($arg:expr),*) => {
        $f($state, $($arg),*).await
    };
    (stateless; $state:expr; $f:path; $($arg:expr),*) => {{
        let _ = $state;
        $f($($arg),*).await
    }};
}

#[doc(hidden)]
#[macro_export]
macro_rules! __mid_dispatch {
    (; $state:expr; $f:path; $($arg:expr),*) => {{
        let conn = $state.conn().map_err(|e| e.to_string())?;
        $f(&conn, $($arg),*)
    }};
    (state; $state:expr; $f:path; $($arg:expr),*) => {
        $crate::__private::tauri::async_runtime::block_on($f($state, $($arg),*))
    };
    (stateless; $state:expr; $f:path; $($arg:expr),*) => {{
        let _ = $state;
        $crate::__private::tauri::async_runtime::block_on($f($($arg),*))
    }};
}

#[allow(clippy::crate_in_macro_def)]
#[macro_export]
macro_rules! commands {
    (
        $( $(#[$flag:ident])? $access:ident $module:ident::$name:ident($($arg:ident: $ty:ty),* $(,)?) -> $ret:ty, $desc:literal; )*
        $(@extra { $($extra:tt)* })?
    ) => {
        $(
            #[$crate::__private::tauri::command]
            pub async fn $name(
                state: $crate::__private::tauri::State<'_, $crate::db::AppState>,
                $($arg: $ty),*
            ) -> $crate::error::AppResult<$ret> {
                $crate::__mid_call!($($flag)?; &*state; crate::$module::$name; $($arg),*)
            }
        )*

        #[allow(non_camel_case_types)]
        mod args {
            #[allow(unused_imports)]
            use super::*;
            $(
                #[derive($crate::__private::serde::Deserialize, $crate::__private::schemars::JsonSchema)]
                #[serde(crate = "mid_core::__private::serde", deny_unknown_fields)]
                #[schemars(crate = "mid_core::__private::schemars")]
                pub struct $name {
                    $(pub $arg: $ty,)*
                }
            )*
        }

        pub const TOOLS: &[$crate::commands::ToolSpec] = &[
            $($crate::commands::ToolSpec {
                name: stringify!($name),
                description: $desc,
                access: $crate::__mid_access!($access),
                input_schema: || $crate::commands::inline_schema::<args::$name>(),
            },)*
        ];

        pub fn dispatch(
            state: &$crate::db::AppState,
            name: &str,
            input: $crate::__private::serde_json::Value,
        ) -> Result<$crate::__private::serde_json::Value, String> {
            match name {
                $(stringify!($name) if $crate::__mid_access!($access) != $crate::commands::Access::AppOnly => {
                    let args::$name { $($arg),* } = $crate::commands::parse_args(input)?;
                    let result = $crate::__mid_dispatch!($($flag)?; state; crate::$module::$name; $($arg),*)
                        .map_err(|e| e.to_string())?;
                    $crate::__private::serde_json::to_value(result).map_err(|e| e.to_string())
                })*
                _ => Err($crate::commands::unknown_tool(name)),
            }
        }

        pub fn handler() -> impl Fn($crate::__private::tauri::ipc::Invoke) -> bool + Send + Sync + 'static {
            $crate::__private::tauri::generate_handler![
                $($name,)*
                $crate::sync::sync_settings,
                $crate::sync::save_sync_settings,
                $crate::sync::sync_now,
                $crate::lock::pin_enabled,
                $crate::lock::set_pin,
                $crate::lock::unlock,
                $crate::lock::pin_cooldown,
                $crate::lock::biometrics_status,
                $crate::lock::set_biometrics,
                $crate::lock::unlock_biometrics,
                $crate::updater::update_status,
                $crate::updater::check_update,
                $crate::updater::install_update,
                $crate::mcp_setup::mcp_setup,
                $crate::mcp_setup::mcp_install_claude_desktop
                $(, $($extra)*)?
            ]
        }
    };
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{self, commands};

    #[test]
    fn the_macro_lists_every_command_with_its_access() {
        let tools: Vec<(&str, Access)> =
            commands::TOOLS.iter().map(|t| (t.name, t.access)).collect();
        assert_eq!(
            tools,
            [
                ("list_items", Access::Read),
                ("save_item", Access::Write),
                ("delete_item", Access::Delete),
                ("count_items", Access::Read),
                ("echo", Access::Add),
                ("save_mcp_access", Access::AppOnly),
            ]
        );
        assert_eq!(commands::TOOLS[0].description, "Lists item names.");
    }

    #[test]
    fn schemas_describe_the_arguments() {
        let schema = (commands::TOOLS[1].input_schema)();
        assert_eq!(schema["type"], "object");
        assert_eq!(
            schema["properties"]["input"]["properties"]["tag"]["type"],
            "string"
        );
        assert_eq!(schema["required"], json!(["input"]));
    }

    #[test]
    fn dispatch_calls_the_module_and_refuses_app_only() {
        let state = testing::state();
        let id = commands::dispatch(
            &state,
            "save_item",
            json!({ "input": { "id": null, "name": "Giro", "tag": "x" } }),
        )
        .unwrap();
        assert_eq!(id, json!(1));
        assert_eq!(
            commands::dispatch(&state, "count_items", json!({})).unwrap(),
            json!(1)
        );
        assert!(commands::dispatch(
            &state,
            "save_mcp_access",
            json!({ "access": { "read_only": false } })
        )
        .is_err());
        let err = commands::dispatch(
            &state,
            "save_item",
            json!({ "input": { "id": null, "name": " ", "tag": "x" } }),
        )
        .unwrap_err();
        assert_eq!(err, "name is missing");
    }

    #[test]
    fn stringified_arguments_are_unpacked() {
        let input = json!({ "input": "{\"a\": 1}", "plain": "text", "list": "[1]" });
        assert_eq!(
            unstring_json_args(input),
            json!({ "input": { "a": 1 }, "plain": "text", "list": [1] })
        );
        let parsed: std::collections::BTreeMap<String, Value> =
            parse_args(json!({ "a": "{\"b\": 2}" })).unwrap();
        assert_eq!(parsed["a"], json!("{\"b\": 2}"));
    }

    #[test]
    fn the_handler_registers_app_and_kit_commands() {
        let _ = commands::handler();
    }
}
