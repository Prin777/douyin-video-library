"""Write MP4 tags through the Windows property handler used by Explorer."""
import ctypes as ct
import uuid


def write_keywords(file, keywords):
    props = ct.WinDLL('propsys')
    shell = ct.WinDLL('shell32')
    ole = ct.WinDLL('ole32')
    pointer = ct.c_void_p
    hresult = ct.c_long

    def check(result):
        if result < 0:
            raise OSError(f'Windows 标记写入失败 (0x{result & 0xffffffff:08X})')

    check(ole.CoInitialize(None))
    store = pointer()
    variant = (ct.c_uint64 * 4)()
    try:
        key = (ct.c_uint32 * 5)()
        check(props.PSGetPropertyKeyFromName('System.Keywords', ct.byref(key)))
        iid = (ct.c_ubyte * 16).from_buffer_copy(
            uuid.UUID('886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99').bytes_le)
        check(shell.SHGetPropertyStoreFromParsingName(
            str(file), None, 2, ct.byref(iid), ct.byref(store)))
        methods = ct.cast(store, ct.POINTER(ct.POINTER(pointer))).contents
        try:
            strings = (ct.c_wchar_p * len(keywords))(*keywords)
            check(props.InitPropVariantFromStringVector(strings, len(keywords), ct.byref(variant)))
            set_value = ct.WINFUNCTYPE(hresult, pointer, pointer, pointer)(methods[6])
            check(set_value(store, ct.byref(key), ct.byref(variant)))
            check(ct.WINFUNCTYPE(hresult, pointer)(methods[7])(store))
        finally:
            ct.WINFUNCTYPE(ct.c_ulong, pointer)(methods[2])(store)
    finally:
        ole.PropVariantClear(ct.byref(variant))
        ole.CoUninitialize()
