use mid_core::settings::{CoreSettings, McpAccess};
use serde_json::Value;

use crate::files::File;
use crate::pages::{NewPage, Page, PageChange, PageSummary, Saved, Version};
use crate::search::Hit;
use crate::spaces::{NavInput, NavItem, NavSpot, Space, SpaceInput};
use crate::types::{Property, PropertyInput, Type, TypeInput};
use crate::views::{Filter, PageRow, Sort, View, ViewInput};

mid_core::commands! {
    read pages::list_pages(space_id: Option<String>, trashed: bool) -> Vec<PageSummary>, "Lists pages with title, type, space, icon and last change, newest change first. space_id limits it to one space. trashed = true lists the trash instead. Pages with unlisted = true are left out of search, backlinks and lists in the app. Texts are read with get_page.";
    read pages::get_page(id: String) -> Page, "Returns one page: details, its text as Markdown, the version of the text and its property values.";
    read search::search_pages(query: String, space_id: Option<String>) -> Vec<Hit>, "Searches titles and texts of all pages, best match first. Every word has to occur, the beginning of a word is enough. Returns up to 30 pages with a snippet. Unlisted pages are left out. space_id limits it to one space.";
    read search::backlinks(id: String) -> Vec<PageSummary>, "Lists the pages that link to this page in their text or in a relation. Unlisted pages are left out.";
    read views::query_pages(type_id: Option<String>, filters: Option<Vec<Filter>>, any: Option<bool>, sorts: Option<Vec<Sort>>, page_id: Option<String>, space_id: Option<String>) -> Vec<PageRow>, "Lists pages with their property values, filtered and sorted. type_id limits it to one type, space_id to one space. All filters have to match, with any = true one is enough. property is a property id or title, created_at, changed_at. op is is, is_not, contains, less, greater, empty or not_empty. A date can be today, today+7 or today-7. sorts are applied in order. page_id is only needed for filters with the value this. Values keep the raw form: option ids for select, page ids for relations.";
    read spaces::list_spaces() -> Vec<Space>, "Lists the spaces with name, icon, home page and number of pages.";
    read views::list_views(type_id: Option<String>, block_id: Option<String>) -> Vec<View>, "Lists the saved views of a type or of a database block on a page, with layout, filters and sorting. Give either type_id or block_id.";
    read views::query_view(id: String, page_id: Option<String>) -> Vec<PageRow>, "Lists the pages a saved view shows, filtered and sorted like in the app. page_id is the page the database block is on. Subrows of a table with nest are only included if they match the filters themselves.";
    read types::list_types(space_id: Option<String>) -> Vec<Type>, "Lists the types of pages with their properties (id, name, kind, options), template and number of pages.";
    read types::list_properties(space_id: Option<String>) -> Vec<Property>, "Lists all properties with kind and options.";
    add pages::create_page(input: NewPage) -> String, "Creates a page and returns its id. title may be empty, markdown is the text. Without markdown the page starts with the template of its type. values sets properties by id, in the form set_value takes. A page with a type goes into the space of the type, otherwise into space_id or the first space.";
    add pages::duplicate_page(id: String) -> String, "Copies a page with text, properties and the views of its databases and returns the id of the copy. The pages listed in the databases are not copied.";
    add pages::append_page(id: String, markdown: String) -> Saved, "Adds Markdown to the end of a page.";
    write pages::update_page(input: PageChange) -> (), "Changes title, icon, type or space of a page. unlisted = true keeps it out of search, backlinks and lists, databases still show it. narrow = true shows the page in a narrower column instead of the full width. Moving to another space removes the type. Fields that are left out stay. An empty string removes the icon or the type.";
    write pages::save_body(id: String, markdown: String, base: Option<String>) -> Saved, "Replaces the whole text of a page. base is the version get_page returned. If the page changed since then nothing is saved: saved is false and the answer has the current text and version. Keep blocks you do not understand word for word.";
    write values::set_value(page_id: String, property_id: String, value: Value) -> (), "Sets one property of a page, null clears it. text, url: string. number: number. date: YYYY-MM-DD or YYYY-MM-DDTHH:MM. checkbox: true or false. select: option id or name. multi_select: list of options. relation: list of page ids. files: list of file ids.";
    delete pages::trash_page(id: String) -> (), "Moves a page to the trash. The user can restore it in the app.";
    write pages::restore_page(id: String) -> (), "Takes a page back out of the trash.";
    app pages::list_versions(page_id: String) -> Vec<Version>, "Lists earlier texts of a page.";
    app pages::keep_version(page_id: String, markdown: String) -> (), "Keeps a text in the history of a page.";
    app pages::restore_version(id: i64) -> (), "Restores an earlier text.";
    #[state] app pages::delete_page(id: String) -> (), "Deletes a page in the trash for good.";
    #[state] app pages::empty_trash(space_id: String) -> (), "Deletes all pages in the trash of a space for good.";
    app types::save_type(input: TypeInput) -> String, "Saves a type with its properties.";
    app types::delete_type(id: String) -> (), "Deletes a type, its pages stay.";
    app types::delete_property(id: String) -> (), "Deletes a property with all its values.";
    app types::save_property(type_id: Option<String>, input: PropertyInput) -> String, "Saves a property and adds it to a type.";
    app types::unlink_property(type_id: String, property_id: String) -> (), "Takes a property off a type, its values stay.";
    app spaces::save_space(input: SpaceInput) -> String, "Saves a space.";
    app spaces::arrange_spaces(ids: Vec<String>) -> (), "Sets the order of the spaces.";
    #[state] app spaces::delete_space(id: String) -> (), "Deletes a space without pages.";
    app spaces::list_nav(space_id: String) -> Vec<NavItem>, "Lists the navigation of a space.";
    app spaces::save_nav(input: NavInput) -> String, "Adds or renames an entry of the navigation.";
    app spaces::arrange_nav(space_id: String, items: Vec<NavSpot>) -> (), "Sets the order of the navigation.";
    app spaces::delete_nav(id: String) -> (), "Removes an entry from the navigation.";
    app views::arrange_views(ids: Vec<String>) -> (), "Sets the order of views.";
    write views::save_view(input: ViewInput) -> String, "Creates a view without id or changes the one with this id and returns its id. A view belongs to a type, or with block_id to a database block on a page. To change a view, read it with list_views and send it back in full. filters and sorts take the form of query_pages, select options go by id or name. group, date, end, hidden, order, widths and totals use property ids. nest is a relation to the same type: a table then shows pages as subrows of the page they link to, filters and totals apply to the main rows. A chart groups by group, chart is bar, line or donut. The layout metric is a tile with name, one large value and a line below: measure is a formula over the filtered pages such as SUMIF([Status]; \"Done\"; [Credits]) / SUM([Credits]), note is a text that may hold formulas in braces such as of {SUM([Credits])} credits, format is number or percent, color is one of the colors for icons. Columns in formulas are [property id] or [name] and are stored as ids, options are compared by name, decimals have a point, values are separated by semicolons. Without measure the pages are counted.";
    app views::delete_view(id: String) -> (), "Deletes a view.";
    app files::get_file(id: String) -> File, "Returns name and size of a file.";
    app pages::data_version() -> i64, "Changes when another process wrote to the database.";
    read settings::get_settings() -> CoreSettings, "Returns the app settings: language, update checks and whether onboarding is done.";
    app settings::save_settings(settings: CoreSettings) -> CoreSettings, "Saves the app settings.";
    app settings::get_mcp_access() -> McpAccess, "Returns the MCP access settings.";
    app settings::save_mcp_access(access: McpAccess) -> McpAccess, "Saves the MCP access settings.";
    @extra {
        crate::files::add_file,
        crate::files::read_file,
        crate::files::missing_files,
        crate::leave::leave,
        crate::files::open_link,
        crate::transfer::export_pages,
        crate::transfer::import_pages,
        crate::transfer::save_download
    }
}

#[cfg(test)]
mod tests {
    use mid_core::AppState;
    use serde_json::{json, Value};

    use crate::testing::state;

    fn rpc(state: &AppState, method: &str, params: Value) -> Value {
        let request = json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params });
        mid_core::mcp::handle(state, &request).unwrap()["result"].clone()
    }

    fn call(state: &AppState, name: &str, arguments: Value) -> Result<Value, String> {
        let result = rpc(
            state,
            "tools/call",
            json!({ "name": name, "arguments": arguments }),
        );
        let text = result["content"][0]["text"].as_str().unwrap();
        if result["isError"] == json!(true) {
            return Err(text.into());
        }
        Ok(serde_json::from_str(text).unwrap())
    }

    #[test]
    fn the_mcp_server_offers_pages_but_nothing_final() {
        let s = state();
        assert_eq!(
            rpc(&s, "initialize", json!({}))["serverInfo"]["name"],
            "midashi"
        );
        let names: Vec<String> = rpc(&s, "tools/list", json!({}))["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["name"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(
            names,
            [
                "list_pages",
                "get_page",
                "search_pages",
                "backlinks",
                "query_pages",
                "list_spaces",
                "list_views",
                "query_view",
                "list_types",
                "list_properties",
                "create_page",
                "duplicate_page",
                "append_page",
                "update_page",
                "save_body",
                "set_value",
                "trash_page",
                "restore_page",
                "save_view",
                "get_settings"
            ]
        );
        assert!(call(&s, "delete_page", json!({ "id": "a" })).is_err());
    }

    #[test]
    fn an_assistant_can_search_read_create_append_and_set_properties() {
        let s = state();
        let id = call(
            &s,
            "create_page",
            json!({ "input": { "title": "Water plants", "type_id": "task", "markdown": "Every morning" } }),
        )
        .unwrap();
        call(
            &s,
            "append_page",
            json!({ "id": id, "markdown": "- roses" }),
        )
        .unwrap();
        call(
            &s,
            "set_value",
            json!({ "page_id": id, "property_id": "status", "value": "Done" }),
        )
        .unwrap();
        let found = call(&s, "search_pages", json!({ "query": "roses" })).unwrap();
        assert_eq!(found[0]["id"], id);
        let page = call(&s, "get_page", json!({ "id": id })).unwrap();
        assert_eq!(page["markdown"], "Every morning\n\n- roses\n");
        assert_eq!(page["values"][0]["value"], "done");
        let done = call(
            &s,
            "query_pages",
            json!({ "type_id": "task", "filters": [{ "property": "status", "op": "is", "value": "done" }] }),
        )
        .unwrap();
        assert_eq!(done.as_array().unwrap().len(), 1);
        let stale = call(
            &s,
            "save_body",
            json!({ "id": id, "markdown": "x", "base": "old" }),
        )
        .unwrap();
        assert_eq!(stale["saved"], json!(false));
        assert_eq!(
            call(&s, "list_pages", json!({ "trashed": false }))
                .unwrap()
                .as_array()
                .unwrap()
                .len(),
            1
        );
    }
}
