import redact

path = filename.decode("utf-8", "surrogateescape")
if redact.removed(path):
    return (None, mode, blob_id)
if "redactor" not in value.data:
    value.data["redactor"] = redact.from_environment()
rules = value.data["redactor"]
new_filename = rules.filename(filename)
if blob_id is not None and mode != b"160000":
    data = value.get_contents_by_identifier(blob_id)
    # Non-text payloads require review; never rewrite raw binary bytes in place.
    if b"\x00" not in data:
        new_data = rules.scrub(path, data)
        if new_data != data:
            blob_id = value.insert_file_with_contents(new_data)
return (new_filename, mode, blob_id)
