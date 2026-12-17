"""Append one XML resource to this APK without rebuilding existing resources."""

import struct


CONFIG_PATH = "res/xml/capture_network_security_config.xml"
CONFIG_NAME = "capture_network_security_config"


def chunks(data, start, end):
    while start < end:
        kind, header_size, size = struct.unpack_from("<HHI", data, start)
        if header_size < 8 or size < header_size or start + size > end:
            raise ValueError("Invalid Android resource chunk")
        yield start, kind, header_size, size
        start += size
    if start != end:
        raise ValueError("Misaligned Android resource chunks")


def sized(data):
    output = bytearray(data)
    struct.pack_into("<I", output, 4, len(output))
    return bytes(output)


def append_string(pool, text):
    kind, header_size, size = struct.unpack_from("<HHI", pool)
    count, style_count, flags, string_start, style_start = struct.unpack_from("<IIIII", pool, 8)
    if kind != 1 or header_size != 28 or size != len(pool):
        raise ValueError("Unexpected string-pool layout")
    offsets = pool[header_size:header_size + 4 * count]
    style_offsets = pool[header_size + 4 * count:header_size + 4 * (count + style_count)]
    text_bytes = pool[string_start:style_start or size]
    styles = pool[style_start:] if style_start else b""
    if flags & 0x100:
        encoded = text.encode("utf-8")
        length = len(text.encode("utf-16-le")) // 2

        def length8(value):
            if value > 0x7fff:
                raise ValueError("String exceeds UTF-8 pool length limit")
            return bytes([value]) if value < 0x80 else bytes([0x80 | (value >> 8), value & 0xff])

        addition = length8(length) + length8(len(encoded)) + encoded + b"\0"
    else:
        encoded = text.encode("utf-16-le")
        length = len(encoded) // 2
        if length >= 0x8000:
            raise ValueError("String exceeds supported UTF-16 pool length")
        addition = struct.pack("<H", length) + encoded + b"\0\0"
    new_text = text_bytes + addition
    new_text += b"\0" * (-len(new_text) % 4)
    new_string_start = header_size + 4 * (count + 1 + style_count)
    new_style_start = new_string_start + len(new_text) if style_start else 0
    header = struct.pack(
        "<HHIIIIII", 1, header_size, new_string_start + len(new_text) + len(styles),
        count + 1, style_count, flags & ~1, new_string_start, new_style_start,
    )
    return header + offsets + struct.pack("<I", len(text_bytes)) + style_offsets + new_text + styles, count


def append_capture_resource(table):
    kind, header_size, total = struct.unpack_from("<HHI", table)
    if kind != 2 or header_size != 12 or total != len(table):
        raise ValueError("Unexpected resource-table header")
    top = list(chunks(table, header_size, total))
    pools = [row for row in top if row[1] == 1]
    packages = [row for row in top if row[1] == 0x200]
    if len(pools) != 1 or len(packages) != 1:
        raise ValueError("Expected one global string pool and one resource package")
    global_position, _, _, global_size = pools[0]
    global_pool, path_index = append_string(table[global_position:global_position + global_size], CONFIG_PATH)
    package_position, _, package_header, package_size = packages[0]
    package = table[package_position:package_position + package_size]
    package_id = struct.unpack_from("<I", package, 8)[0]
    type_pool_offset = struct.unpack_from("<I", package, 268)[0]
    key_pool_offset = struct.unpack_from("<I", package, 276)[0]
    child_rows = list(chunks(package, package_header, len(package)))
    key_size = struct.unpack_from("<I", package, key_pool_offset + 4)[0]
    key_pool, key_index = append_string(package[key_pool_offset:key_pool_offset + key_size], CONFIG_NAME)
    xml_type = 0x19
    specs = [row for row in child_rows if row[1] == 0x202 and package[row[0] + 8] == xml_type]
    types = [row for row in child_rows if row[1] == 0x201 and package[row[0] + 8] == xml_type]
    if len(specs) != 1 or len(types) != 1:
        raise ValueError("Expected one default XML resource type")
    spec_position, _, spec_header, spec_size = specs[0]
    spec = bytearray(package[spec_position:spec_position + spec_size])
    entry_count = struct.unpack_from("<I", spec, 12)[0]
    if spec_header != 16 or spec_size != spec_header + entry_count * 4:
        raise ValueError("Unexpected XML type-spec layout")
    struct.pack_into("<I", spec, 12, entry_count + 1)
    spec.extend(struct.pack("<I", 0))

    type_position, _, type_header, type_size = types[0]
    resource_type = package[type_position:type_position + type_size]
    count, entries_start = struct.unpack_from("<II", resource_type, 12)
    if count != entry_count or resource_type[9] != 0 or entries_start != type_header + 4 * count:
        raise ValueError("Unexpected XML entry offset layout")
    type_prefix = bytearray(resource_type[:type_header])
    struct.pack_into("<II", type_prefix, 12, count + 1, entries_start + 4)
    entries = resource_type[entries_start:]
    new_entry = struct.pack("<HHIHBBI", 8, 0, key_index, 8, 0, 3, path_index)
    new_type = sized(type_prefix + resource_type[type_header:entries_start]
                     + struct.pack("<I", len(entries)) + entries + new_entry)

    replacements = {key_pool_offset: key_pool, spec_position: sized(spec), type_position: new_type}
    package_prefix = bytearray(package[:package_header])
    package_body = bytearray()
    new_offsets = {}
    for position, _, _, size in child_rows:
        new_offsets[position] = package_header + len(package_body)
        package_body.extend(replacements.get(position, package[position:position + size]))
    struct.pack_into("<I", package_prefix, 268, new_offsets[type_pool_offset])
    struct.pack_into("<I", package_prefix, 276, new_offsets[key_pool_offset])
    rebuilt_package = sized(package_prefix + package_body)
    output = bytearray(table[:header_size])
    for position, _, _, size in top:
        output.extend(global_pool if position == global_position else
                      rebuilt_package if position == package_position else table[position:position + size])
    return sized(output), (package_id << 24) | (xml_type << 16) | entry_count
