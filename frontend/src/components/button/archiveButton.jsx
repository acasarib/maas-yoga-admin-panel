import React from 'react'
import ArchiveIcon from '@mui/icons-material/Archive';
import UnarchiveIcon from '@mui/icons-material/Unarchive';
import { Tooltip } from '@mui/material';

const ArchiveButton = ({ archived = false, ...props }) => {
  return (<Tooltip title={archived ? "Desarchivar" : "Archivar"}>
    <button className="rounded-full p-1 bg-gray-200 hover:bg-gray-300 hover:shadow-md mx-1 transition-all duration-200 ease-in-out transform" {...props}>
      {archived ? <UnarchiveIcon /> : <ArchiveIcon />}
    </button>
  </Tooltip>)
}

export default ArchiveButton
